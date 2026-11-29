import { router } from '@forge/bridge';

/** Opens a Jira issue in the host product (Forge router). */
export function openIssue(key: string) {
  void router.navigate(`/browse/${encodeURIComponent(key)}`);
}
