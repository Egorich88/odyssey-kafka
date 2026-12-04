import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.rmi.registry.LocateRegistry;
import java.rmi.server.RMISocketFactory;
import java.security.*;
import java.security.cert.CertificateFactory;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.*;
import javax.management.remote.JMXConnector;
import javax.management.remote.rmi.*;
import javax.net.ssl.*;

// Один процесс обслуживает только один брокер: глобальные фабрики RMI и JSSE изолированы.
public final class OdysseyJmx {
    static String host, address;
    static int registryPort, serverPort, timeout;
    static SSLContext tls;

    static final class Forbidden extends IOException {}
    static Socket connect(String claimed, int port, boolean registry) throws IOException {
        if (port != (registry ? registryPort : serverPort) ||
                !(host.equalsIgnoreCase(claimed) || address.equals(claimed))) throw new Forbidden();
        Socket raw = new Socket();
        try {
            raw.connect(new InetSocketAddress(InetAddress.getByName(address), port), timeout);
            raw.setSoTimeout(timeout);
            SSLSocket ssl = (SSLSocket) tls.getSocketFactory().createSocket(raw, host, port, true);
            SSLParameters params = ssl.getSSLParameters();
            params.setEndpointIdentificationAlgorithm("HTTPS");
            ssl.setSSLParameters(params);
            ssl.startHandshake();
            return ssl;
        } catch (IOException | RuntimeException e) { raw.close(); throw e; }
    }
    // Стандартный SslRMIClientSocketFactory из stub делегирует этой фабрике.
    public static final class Pinned extends SSLSocketFactory {
        public String[] getDefaultCipherSuites() { return tls.getSocketFactory().getDefaultCipherSuites(); }
        public String[] getSupportedCipherSuites() { return tls.getSocketFactory().getSupportedCipherSuites(); }
        public Socket createSocket(String h,int p) throws IOException { return connect(h,p,false); }
        public Socket createSocket(InetAddress h,int p) throws IOException { throw new Forbidden(); }
        public Socket createSocket(String h,int p,InetAddress l,int n) throws IOException { throw new Forbidden(); }
        public Socket createSocket(InetAddress h,int p,InetAddress l,int n) throws IOException { throw new Forbidden(); }
        public Socket createSocket(Socket s,String h,int p,boolean c) throws IOException { throw new Forbidden(); }
    }

    static ObjectInputFilter.Status filter(ObjectInputFilter.FilterInfo info) {
        if (info.depth()>32 || info.arrayLength()>16384 || info.references()>50000 || info.streamBytes()>2_000_000)
            return ObjectInputFilter.Status.REJECTED;
        Class<?> c=info.serialClass();
        if (c==null) return ObjectInputFilter.Status.UNDECIDED;
        while(c.isArray()) c=c.getComponentType();
        if (c.isPrimitive()) return ObjectInputFilter.Status.ALLOWED;
        if (java.lang.reflect.Proxy.isProxyClass(c) && Arrays.stream(c.getInterfaces()).allMatch(i ->
                i==RMIServer.class || i==RMIConnection.class || i==java.rmi.Remote.class)) return ObjectInputFilter.Status.ALLOWED;
        return switch(c.getName()) {
            case "java.lang.String","java.lang.Number","java.lang.Long","java.lang.Integer","java.lang.Byte",
                 "java.lang.Short","java.lang.Boolean","java.lang.Float","java.lang.Double","java.lang.Object",
                 "java.lang.reflect.Proxy","java.rmi.Remote","java.rmi.server.RemoteObject",
                 "java.rmi.server.RemoteStub","java.rmi.server.RemoteObjectInvocationHandler",
                 "javax.management.remote.rmi.RMIServer","javax.management.remote.rmi.RMIConnection",
                 "javax.management.remote.rmi.RMIServerImpl_Stub","javax.management.remote.rmi.RMIConnectionImpl_Stub",
                 "javax.rmi.ssl.SslRMIClientSocketFactory","javax.management.ObjectName",
                 "javax.management.openmbean.CompositeDataSupport","javax.management.openmbean.CompositeType",
                 "javax.management.openmbean.OpenType","javax.management.openmbean.SimpleType",
                 "java.util.HashSet","java.util.LinkedHashSet","java.util.Map$Entry","java.util.TreeMap",
                 "javax.management.Attribute","javax.management.AttributeList","java.util.ArrayList",
                 "javax.management.InstanceNotFoundException","javax.management.AttributeNotFoundException",
                 "javax.management.OperationsException","javax.management.JMException","java.lang.Exception",
                 "java.lang.Throwable","java.lang.StackTraceElement","java.util.Collections$EmptyList",
                 "java.lang.SecurityException","java.lang.RuntimeException" -> ObjectInputFilter.Status.ALLOWED;
            default -> ObjectInputFilter.Status.REJECTED;
        };
    }

    static String field(BufferedReader reader) throws IOException {
        return new String(Base64.getDecoder().decode(reader.readLine()),StandardCharsets.UTF_8);
    }

    static SSLContext context(String ca,String cert,String key) throws Exception {
        CertificateFactory cf=CertificateFactory.getInstance("X.509");
        KeyStore trust=KeyStore.getInstance("PKCS12");
        trust.load(null,null);
        int n=0;
        for (var item: cf.generateCertificates(new ByteArrayInputStream(ca.getBytes(StandardCharsets.US_ASCII))))
            trust.setCertificateEntry("ca"+n++,item);
        TrustManagerFactory tm=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        tm.init(trust);
        KeyManager[] km=null;
        if (!cert.isEmpty()) {
            var chain=cf.generateCertificates(new ByteArrayInputStream(cert.getBytes(StandardCharsets.US_ASCII)))
                .toArray(java.security.cert.Certificate[]::new);
            byte[] der=Base64.getMimeDecoder().decode(key.replace("-----BEGIN PRIVATE KEY-----","").replace("-----END PRIVATE KEY-----",""));
            PrivateKey pk=KeyFactory.getInstance(chain[0].getPublicKey().getAlgorithm()).generatePrivate(new PKCS8EncodedKeySpec(der));
            KeyStore ks=KeyStore.getInstance("PKCS12"); ks.load(null,null);
            ks.setKeyEntry("client",pk,new char[0],chain);
            KeyManagerFactory factory=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
            factory.init(ks,new char[0]); km=factory.getKeyManagers();
        }
        SSLContext ctx=SSLContext.getInstance("TLS");
        ctx.init(km,tm.getTrustManagers(),null);
        return ctx;
    }

    static void collect() throws Exception {
        var in=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.US_ASCII));
        host=field(in); address=field(in); registryPort=Integer.parseInt(field(in));
        serverPort=Integer.parseInt(field(in)); timeout=Integer.parseInt(field(in));
        String user=field(in), password=field(in);
        Security.setProperty("ssl.SocketFactory.provider",Pinned.class.getName());
        tls=context(field(in),field(in),field(in));
        if (!(SSLSocketFactory.getDefault() instanceof Pinned)) throw new Forbidden();
        RMISocketFactory.setSocketFactory(new RMISocketFactory() {
            public Socket createSocket(String h,int p) throws IOException { throw new Forbidden(); }
            public ServerSocket createServerSocket(int p) throws IOException { throw new Forbidden(); }
        });
        ObjectInputFilter.Config.setSerialFilter(OdysseyJmx::filter);
        var registry=LocateRegistry.getRegistry(host,registryPort,(h,p)->connect(h,p,true));
        var stub=(RMIServer)registry.lookup("jmxrmi");
        try(var client=new RMIConnector(stub,Map.of(JMXConnector.CREDENTIALS,new String[]{user,password}))) {
            client.connect();
            new Metrics(client.getMBeanServerConnection()).read();
        }
    }
    public static void main(String[] args) {
        try { collect(); }
        catch (Exception e) {
            int status=1;
            for (Throwable t=e;t!=null;t=t.getCause()) {
                if(t instanceof SecurityException) status=2;
                if(t instanceof SSLException) status=3;
                if(t instanceof Forbidden || t instanceof InvalidClassException) status=4;
            }
            System.exit(status);
        }
    }
}
