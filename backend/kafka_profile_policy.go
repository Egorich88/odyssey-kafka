package main

import "strings"

func isGSSAPIProfile(cfg kafkaAuthConfig) bool {
	return strings.EqualFold(strings.TrimSpace(cfg.AuthType), "SASL_GSSAPI") ||
		strings.EqualFold(strings.TrimSpace(cfg.SASLMechanism), "GSSAPI") ||
		strings.EqualFold(strings.TrimSpace(cfg.SASLMechanism), "KERBEROS")
}
