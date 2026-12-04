"""Интеграционная проверка штатного TLS/RMI агента локальной JVM."""
import base64
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parent


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class Transport(unittest.TestCase):
    def test_tls_rmi(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            password = secrets.token_hex(16)
            def run(args):
                subprocess.run(args, cwd=d, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
            run(["javac", "-d", tmp, str(ROOT / "OdysseyJmx.java"), str(ROOT / "Metrics.java")])
            (d/"Fixture.java").write_text("class Fixture { public static void main(String[] args) throws Exception { Thread.sleep(90000); } }")
            run(["javac", "Fixture.java"])
            run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-subj","/CN=localhost",
                 "-addext","subjectAltName=DNS:localhost","-days","1","-out","cert.pem","-keyout","key.pem"])
            run(["openssl","pkcs12","-export","-inkey","key.pem","-in","cert.pem","-out","server.p12","-passout","pass:"+password])
            run(["keytool","-importcert","-noprompt","-alias","fixture","-file","cert.pem","-keystore","trust.p12","-storepass",password])
            (d/"access").write_text("odysseyMonitor readonly\n")
            (d/"password").write_text("odysseyMonitor "+password+"\n")
            (d/"password").chmod(0o600)
            ssl = d/"ssl.config"
            ssl.write_text(f"javax.net.ssl.keyStore={d}/server.p12\njavax.net.ssl.keyStorePassword={password}\n"
                           f"javax.net.ssl.trustStore={d}/trust.p12\njavax.net.ssl.trustStorePassword={password}\n")
            ssl.chmod(0o600)
            registry, server = port(), port()
            kafka = os.environ.get("ODYSSEY_TEST_KAFKA_HOME")
            entry = ["-cp", tmp, "Fixture"]
            if kafka:
                plain, quorum = port(), port()
                endpoint = f"127.0.0.1:{plain}"
                props = d/"server.properties"
                props.write_text(f"process.roles=broker,controller\nnode.id=1\ncontroller.quorum.voters=1@127.0.0.1:{quorum}\n"
                                 f"listeners=PLAINTEXT://{endpoint},CONTROLLER://127.0.0.1:{quorum}\nadvertised.listeners=PLAINTEXT://{endpoint}\n"
                                 f"controller.listener.names=CONTROLLER\nlistener.security.protocol.map=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT\n"
                                 f"log.dirs={d}/kraft\noffsets.topic.replication.factor=1\ngroup.initial.rebalance.delay.ms=0\n")
                cli = lambda name: str(Path(kafka)/"bin"/(name+".sh"))
                cluster = subprocess.check_output([cli("kafka-storage"),"random-uuid"],text=True).strip()
                run([cli("kafka-storage"),"format","-t",cluster,"-c",str(props)])
                entry = ["-Xmx384m","-cp",kafka+"/libs/*","kafka.Kafka",str(props)]
            with subprocess.Popen(["java", "-Djava.rmi.server.hostname=localhost","-Dcom.sun.management.jmxremote.host=127.0.0.1",
                f"-Dcom.sun.management.jmxremote.port={registry}", f"-Dcom.sun.management.jmxremote.rmi.port={server}",
                "-Dcom.sun.management.jmxremote.registry.ssl=true","-Dcom.sun.management.jmxremote.ssl.need.client.auth=true",
                f"-Dcom.sun.management.jmxremote.password.file={d}/password",f"-Dcom.sun.management.jmxremote.access.file={d}/access",
                f"-Dcom.sun.management.jmxremote.ssl.config.file={ssl}", *entry],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as process:
                try:
                    for _ in range(100):
                        if process.poll() is not None: self.fail("Тестовая JVM не запустилась")
                        try:
                            with socket.create_connection(("127.0.0.1",registry),0.2): break
                        except OSError: time.sleep(.1)
                    cert=(d/"cert.pem").read_text()
                    fields=["localhost","127.0.0.1",str(registry),str(server),"3000","odysseyMonitor",password,cert,cert,(d/"key.pem").read_text()]
                    def sample(values):
                        data=b"\n".join(base64.b64encode(x.encode()) for x in values)+b"\n"
                        return subprocess.run(["java","-cp",tmp,"OdysseyJmx"],input=data,capture_output=True,timeout=20)
                    if kafka:
                        run([cli("kafka-topics"),"--bootstrap-server",endpoint,"--create","--topic","odyssey-jmx-check","--partitions","1","--replication-factor","1"])
                        subprocess.run([cli("kafka-console-producer"),"--bootstrap-server",endpoint,"--topic","odyssey-jmx-check"],
                                       input=b"jmx-metric-check\n",check=True,timeout=30,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
                        run([cli("kafka-console-consumer"),"--bootstrap-server",endpoint,"--topic","odyssey-jmx-check","--from-beginning","--max-messages","1","--timeout-ms","15000"])
                    ok=sample(fields)
                    self.assertEqual(ok.returncode,0, "Ошибка защищённого опроса")
                    values={base64.b64decode(k).decode():base64.b64decode(v).decode() for _,k,v in
                            (line.split(b"\t") for line in ok.stdout.splitlines())}
                    self.assertGreater(int(values["jvm.heap.used"]),0)
                    self.assertGreater(int(values["jvm.ThreadCount"]),0)
                    self.assertLessEqual(int(values["jvm.heap.used"]),int(values["jvm.heap.committed"]))
                    if kafka:
                        self.assertGreater(int(values["kafka.BytesInPerSec"]),0)
                        self.assertGreater(int(values["kafka.BytesOutPerSec"]),0)
                        self.assertEqual(int(values["topic.odyssey-jmx-check.MessagesInPerSec"]),1)
                        for request in ["Produce","FetchConsumer"]:
                            self.assertGreaterEqual(float(values[f"kafka.{request}.TotalTimeMs.p95"]),0)
                    else:
                        self.assertNotIn("kafka.Produce.TotalTimeMs.p95",values)
                    for i,change in [(0,"127.0.0.1"),(3,str(port())),(6,"invalid"),(8,"")]:
                        invalid=fields.copy()
                        invalid[i]=change
                        self.assertNotEqual(sample(invalid).returncode,0)
                finally:
                    process.terminate()
                    process.wait(timeout=10)

if __name__ == "__main__":
    unittest.main()
