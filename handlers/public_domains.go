package handlers

import (
	_ "embed"
	"strings"
	"sync"
)

// publicDomainsList is the npm package free-email-domains, one domain per
// line. Update it with `make public-domains`.
//
//go:embed publicdomains/domains.txt
var publicDomainsList string

var publicDomains = sync.OnceValue(func() map[string]struct{} {
	domains := map[string]struct{}{}
	for d := range strings.Lines(publicDomainsList) {
		domains[strings.TrimSpace(d)] = struct{}{}
	}
	return domains
})

// isPublicDomain reports whether anyone can get an email address at domain,
// so it doesn't identify a company.
func isPublicDomain(domain string) bool {
	_, ok := publicDomains()[domain]
	return ok
}
