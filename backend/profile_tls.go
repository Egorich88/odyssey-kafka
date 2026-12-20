package main

import "crypto/tls"

type ProfileTLSProvider interface{ TLSConfig(string) *tls.Config }
