package main

import (
	"context"
	"errors"
	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kerr"
	"github.com/twmb/franz-go/pkg/kgo"
	"github.com/twmb/franz-go/pkg/kmsg"
	"reflect"
	"testing"
	"time"
)

type franzWriteMock struct {
	calls    int
	response kmsg.Response
	err      error
}

func (m *franzWriteMock) Request(context.Context, kmsg.Request) (kmsg.Response, error) {
	m.calls++
	return m.response, m.err
}
func TestFranzSingleWrite(t *testing.T) {
	name := "sample"
	for _, tc := range []struct {
		req  kmsg.Request
		resp kmsg.Response
	}{
		{kmsg.NewPtrCreateTopicsRequest(), &kmsg.CreateTopicsResponse{Topics: []kmsg.CreateTopicsResponseTopic{{Topic: name}}}},
		{kmsg.NewPtrDeleteTopicsRequest(), &kmsg.DeleteTopicsResponse{Topics: []kmsg.DeleteTopicsResponseTopic{{Topic: &name}}}},
		{kmsg.NewPtrAlterConfigsRequest(), &kmsg.AlterConfigsResponse{Resources: []kmsg.AlterConfigsResponseResource{{ResourceName: name, ResourceType: kmsg.ConfigResourceTypeTopic}}}},
	} {
		m := &franzWriteMock{response: tc.resp}
		if err := writeTopicOnce(t.Context(), m, name, tc.req); err != nil || m.calls != 1 {
			t.Fatal(err)
		}
		if err := writeTopicOnce(t.Context(), m, "other", tc.req); err != errFranzWriteUnknown {
			t.Fatal(err)
		}
		m.err = context.DeadlineExceeded
		if err := writeTopicOnce(t.Context(), m, name, tc.req); err != errFranzWriteUnknown || m.calls != 3 {
			t.Fatal(err, m.calls)
		}
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		if err := writeTopicOnce(ctx, m, name, tc.req); !errors.Is(err, context.Canceled) || m.calls != 3 {
			t.Fatal(err)
		}
	}
	denied := &franzWriteMock{response: &kmsg.CreateTopicsResponse{Topics: []kmsg.CreateTopicsResponseTopic{{Topic: name, ErrorCode: kerr.TopicAuthorizationFailed.Code}}}}
	if writeTopicOnce(t.Context(), denied, name, kmsg.NewPtrCreateTopicsRequest()) != kerr.TopicAuthorizationFailed {
		t.Fatal("права")
	}
}
func TestFranzCoreRegistry(t *testing.T) {
	reg := newFranzRegistry(nil)
	defer reg.brokerProvider.(*FranzProvider).Close()
	v := reflect.ValueOf(reg)
	for i := 0; i < v.NumField(); i++ {
		if v.Field(i).IsNil() || v.Field(i).Elem().Type() != reflect.TypeOf((*FranzProvider)(nil)) {
			t.Fatal(v.Type().Field(i).Name)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := reg.messagesProvider.ReadMessages(ctx, "p", "topic", 0, 0, 1, ""); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if _, err := reg.groupProvider.OpenGroups(ctx, "p"); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if _, err := reg.topicAdministration.OpenTopicAdmin(ctx, "p"); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
func TestFranzCoreTopics(t *testing.T) {
	m, err := decodeFranzMetadata(metadataFixture(1))
	if err != nil {
		t.Fatal(err)
	}
	session := franzTopics{franzMetadata: m}
	rows, err := session.List()
	if err != nil || len(rows) != 1 || rows[0].ReplicationFactor != 2 || rows[0].Partitions != 1 {
		t.Fatal(rows, err)
	}
	if n, u, err := session.partitionCounts(); err != nil || n != 1 || u != 1 {
		t.Fatal(n, u, err)
	}
	if _, err := session.Detail("absent"); err != kerr.UnknownTopicOrPartition {
		t.Fatal(err)
	}
	m.topics["bad"] = nil
	if _, _, err := session.partitionCounts(); err == nil {
		t.Fatal("неполный ответ")
	}
}
func TestFranzCoreGroups(t *testing.T) {
	d := kadm.DescribedGroup{Group: "g", State: "Stable", Members: []kadm.DescribedGroupMember{{MemberID: "z"}, {MemberID: "a"}}}
	out := franzGroupDetails(d, map[string]map[int32]int64{"b": {0: 2, 1: -1}, "a": {0: 12}}, func(_ string, _ int32) (int64, error) { return 9, nil })
	if out.Lag != 7 || out.Partitions != 3 || out.Members != 2 || out.MembersDetail[0].ID != "a" || out.Offsets[0].Topic != "a" {
		t.Fatal(out)
	}
}
func TestFranzRecordFilter(t *testing.T) {
	var out MessagesResponse
	for _, key := range []string{"abc", "DEF"} {
		appendFranzRecord(&out, &kgo.Record{Partition: 3, Offset: 10, Timestamp: time.Unix(1, 0), Key: []byte(key)}, "def")
	}
	if len(out.Messages) != 1 || out.Messages[0].Key != "DEF" || out.Messages[0].Partition != 3 || out.Messages[0].Offset != 10 {
		t.Fatal(out)
	}
}
