// User-level policy only. Edit here, then /reload; never trust a project's overrides.
export const policies = {
  resources: true,
  shell: true,
  gitHooks: true,
  promptSecrets: true,
  sensitiveData: true,
  injection: true,
  organization: true,
};
