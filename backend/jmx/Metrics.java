import java.util.*;
import java.nio.charset.StandardCharsets;
import javax.management.*;
import javax.management.openmbean.CompositeData;

// Каталог запросов закрыт: имена, маски и атрибуты задаёт только этот класс.
final class Metrics {
    final MBeanServerConnection server;
    Metrics(MBeanServerConnection server) { this.server = server; }

    Map<String,Object> attributes(ObjectName name, String... attrs) throws Exception {
        Map<String,Object> result = new HashMap<>();
        try {
            for (Attribute a : server.getAttributes(name,attrs).asList()) result.put(a.getName(),a.getValue());
        } catch (InstanceNotFoundException ignored) {
            // Набор MBeans зависит от версии JVM, Kafka и активности брокера.
        }
        return result;
    }
    void emit(String kind, String key, Object value) {
        if (value instanceof Number n && (!Double.isFinite(n.doubleValue()) || n.doubleValue()<0)) return;
        if (value==null || key.length()>320 || value.toString().length()>256) return;
        var encoder = Base64.getEncoder();
        System.out.println(kind+"\t"+encoder.encodeToString(key.getBytes(StandardCharsets.UTF_8))+
            "\t"+encoder.encodeToString(value.toString().getBytes(StandardCharsets.UTF_8)));
    }
    List<ObjectName> names(String pattern,int limit) throws Exception {
        return server.queryNames(new ObjectName(pattern),null).stream().sorted().limit(limit).toList();
    }
    void gauges(String bean,String prefix,String... attrs) throws Exception {
        attributes(new ObjectName(bean),attrs).forEach((k,v)->emit("g",prefix+k,v));
    }
    void memory(Object usage,String prefix) {
        if (usage instanceof CompositeData data)
            for (String k:List.of("used","committed","max")) emit("g",prefix+"."+k,data.get(k));
    }
    void meter(ObjectName name,String key) throws Exception {
        emit("c",key,attributes(name,"Count").get("Count"));
    }
    void read() throws Exception {
        var runtime=attributes(new ObjectName("java.lang:type=Runtime"),"StartTime","Uptime","VmVersion");
        emit("g","jvm.StartTime",runtime.get("StartTime"));
        emit("g","jvm.Uptime",runtime.get("Uptime"));
        emit("s","jvm.VmVersion",runtime.get("VmVersion"));
        var mem=attributes(new ObjectName("java.lang:type=Memory"),"HeapMemoryUsage","NonHeapMemoryUsage");
        memory(mem.get("HeapMemoryUsage"),"jvm.heap");
        memory(mem.get("NonHeapMemoryUsage"),"jvm.nonHeap");
        for (var n:names("java.lang:type=MemoryPool,name=*",32))
            memory(attributes(n,"Usage").get("Usage"),"jvm.pool."+n.getKeyProperty("name"));
        for (var n:names("java.lang:type=GarbageCollector,name=*",8))
            attributes(n,"CollectionCount","CollectionTime").forEach((k,v)->emit("g","jvm.gc."+n.getKeyProperty("name")+"."+k,v));
        gauges("java.lang:type=Threading","jvm.","ThreadCount","PeakThreadCount","DaemonThreadCount");
        gauges("java.lang:type=ClassLoading","jvm.","LoadedClassCount");
        gauges("java.lang:type=OperatingSystem","jvm.","ProcessCpuLoad","ProcessCpuTime","OpenFileDescriptorCount");
        String broker="kafka.server:type=BrokerTopicMetrics,name=";
        for (String key:List.of("BytesInPerSec","BytesOutPerSec","MessagesInPerSec","ReplicationBytesInPerSec",
                "ReplicationBytesOutPerSec","FailedProduceRequestsPerSec","FailedFetchRequestsPerSec"))
            meter(new ObjectName(broker+key),"kafka."+key);
        for (var topic:names(broker+"BytesInPerSec,topic=*",16)) {
            String name=topic.getKeyProperty("topic");
            if (!name.matches("[a-zA-Z0-9._-]{1,249}")) continue;
            for(String key:List.of("BytesInPerSec","BytesOutPerSec","MessagesInPerSec"))
                meter(new ObjectName(broker+key+",topic="+name),"topic."+name+"."+key);
        }
        for(String request:List.of("Produce","FetchConsumer","FetchFollower")) {
            String category="kafka.network:type=RequestMetrics,name=";
            String suffix=",request="+request;
            String prefix="kafka."+request+".";
            var versions=names(category+"RequestsPerSec"+suffix+",version=*",64);
            if(versions.isEmpty()) meter(new ObjectName(category+"RequestsPerSec"+suffix),prefix+"RequestsPerSec");
            else for(var n:versions) meter(n,prefix+"RequestsPerSec.v"+n.getKeyProperty("version"));
            for(String metric:List.of("TotalTimeMs","RequestQueueTimeMs","LocalTimeMs","RemoteTimeMs","ResponseQueueTimeMs","ResponseSendTimeMs")) {
                var a=attributes(new ObjectName(category+metric+suffix),"50thPercentile","95thPercentile","99thPercentile","Count");
                if (a.get("Count") instanceof Number count && count.longValue()>0)
                    for(int q:List.of(50,95,99)) emit("g",prefix+metric+".p"+q,a.get(q+"thPercentile"));
            }
        }
        for(String metric:List.of("RequestQueueSize","ResponseQueueSize"))
            emit("g","kafka."+metric,attributes(new ObjectName("kafka.network:type=RequestChannel,name="+metric),"Value").get("Value"));
        emit("g","kafka.NetworkProcessorAvgIdlePercent",attributes(new ObjectName("kafka.network:type=SocketServer,name=NetworkProcessorAvgIdlePercent"),"Value").get("Value"));
        emit("g","kafka.RequestHandlerAvgIdlePercent",attributes(new ObjectName("kafka.server:type=KafkaRequestHandlerPool,name=RequestHandlerAvgIdlePercent"),"OneMinuteRate").get("OneMinuteRate"));
        for(String metric:List.of("IsrShrinksPerSec","IsrExpandsPerSec"))
            meter(new ObjectName("kafka.server:type=ReplicaManager,name="+metric),"kafka."+metric);
    }
}
