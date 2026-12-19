package main

type kafkaAuthConfig struct {
	Bootstrap           string `json:"brokers"`
	AuthType            string `json:"authType"`
	Username            string `json:"username"`
	Password            string `json:"password"`
	Cert                string `json:"cert"`
	Key                 string `json:"key"`
	CA                  string `json:"ca"`
	SASLMechanism       string `json:"saslMechanism"`
	KerberosUsername    string `json:"kerberosUsername"`
	KerberosPassword    string `json:"kerberosPassword"`
	KerberosRealm       string `json:"kerberosRealm"`
	KerberosServiceName string `json:"kerberosServiceName"`
	KerberosConfigPath  string `json:"kerberosConfigPath"`
	KerberosKeytabPath  string `json:"kerberosKeytabPath"`
}

type KafkaProfileValidator interface{ ValidateProfile(kafkaAuthConfig) error }

var kafkaProfileValidator KafkaProfileValidator = SaramaProvider{}
