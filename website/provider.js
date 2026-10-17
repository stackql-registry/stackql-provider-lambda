// The only site-local identity the microsite needs. Everything else comes
// from the shared stackql/docusaurus-config, vendored to .shared-config/ at
// build time (see package.json vendor-config).
export const providerName = 'lambda';
export const providerTitle = 'Lambda Cloud';

// Optional: the scoping server variable and its environment variable
// (x-stackQL-envVar). scripts/sanitize-docs.mjs annotates the generated
// examples "required unless <env var> is set" when both are set; null for a
// fixed-host API - the Lambda Cloud API key determines the account.
export const scopeVariable = null;
export const scopeEnvVar = null;
