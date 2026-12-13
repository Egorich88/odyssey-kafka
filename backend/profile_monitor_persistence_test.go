package main

import (
	"reflect"
	"testing"
)

func TestProfileMonitoringSurvivesUpdateAndRestart(t *testing.T) {
	store, data, key := testOwnerStore(t)
	profile, err := store.putProfile(storedKafkaProfile{Name: "test-mTLS", Config: kafkaAuthConfig{Bootstrap: "192.0.2.1:9095", AuthType: "MTLS"}}, true)
	if err != nil {
		t.Fatal(err)
	}
	other, err := store.putProfile(storedKafkaProfile{Name: "other"}, true)
	if err != nil {
		t.Fatal(err)
	}
	ssh := monitorSettings{PrivateKey: "synthetic-private-key"}
	jmx := &jmxSettings{jmxConfig: defaultJMXConfig(), Password: "synthetic-password", ClientKey: "synthetic-client-key"}
	jmx.Enabled = true
	for id := int32(1); id <= 7; id++ {
		ssh.Targets = append(ssh.Targets, monitorTarget{BrokerID: id, Endpoint: "192.0.2.1:22", HostKey: "synthetic-host-key"})
		jmx.Targets = append(jmx.Targets, jmxTarget{BrokerID: id, Host: "192.0.2.1"})
	}
	profile, err = store.setMonitor(profile.ID, profile.Revision, ssh)
	if err != nil {
		t.Fatal(err)
	}
	profile, err = store.setJMX(profile.ID, profile.Revision, jmx)
	if err != nil {
		t.Fatal(err)
	}
	// Обновление подключения не должно затирать настройки мониторинга.
	update := storedKafkaProfile{ID: profile.ID, Revision: profile.Revision, Name: "renamed", Config: profile.Config}
	profile, err = store.putProfile(update, false)
	if err != nil {
		t.Fatal(err)
	}
	reopened, err := openOwnerStore(data, key)
	if err != nil {
		t.Fatal(err)
	}
	loaded, ok := reopened.profile(profile.ID)
	if !ok || !reflect.DeepEqual(loaded.Monitor, &ssh) || !reflect.DeepEqual(loaded.JMX, jmx) || loaded.Revision != profile.Revision {
		t.Fatal("настройки или ревизия потеряны после повторного открытия")
	}
	unrelated, _ := reopened.profile(other.ID)
	if unrelated.Monitor != nil || unrelated.JMX != nil {
		t.Fatal("настройки попали в другой профиль")
	}
	if _, err := reopened.setJMX(profile.ID, profile.Revision-1, nil); err == nil {
		t.Fatal("устаревшая ревизия принята")
	}
}
