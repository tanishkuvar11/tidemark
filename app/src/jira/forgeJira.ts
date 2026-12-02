import api, { route } from '@forge/api';
import { adf, JiraError, type JiraPort, type JiraProject, type Organization } from './port';

type Requester=ReturnType<typeof api.asUser> | ReturnType<typeof api.asApp>;

async function json<T>(res: Response | { ok: boolean; status: number; text(): Promise<string> }, what: string): Promise<T> {
  const text=await res.text();
  if(!res.ok) {
    let detail=text.slice(0, 300);
    try {
      const j=JSON.parse(text) as { errorMessages?: string[]; errors?: Record<string, string> };
      detail=[...(j.errorMessages ?? []), ...Object.values(j.errors ?? {})].join(' ') || detail;
    } catch {
      /* keep raw text */
    }
    throw new JiraError(res.status, `${what} failed (${res.status}): ${detail}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

/**
 * Jira REST v3 through Forge. `as` chooses the identity: user actions (bootstrap from the setup page)
 * run as the user; background work (scheduled warnings) runs as the app.
 */
export function forgeJira(as: 'user' | 'app'): JiraPort {
  const req=(): Requester => (as==='user' ? api.asUser() : api.asApp());
  const call=async <T>(r: ReturnType<typeof route>, what: string, init?: { method: string; body?: unknown }) =>
    json<T>(await req().requestJira(r, { method: init?.method ?? 'GET', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, ...(init?.body!==undefined ? { body: JSON.stringify(init.body) } : {}) }), what);

  return {
    async getProject(key) {
      try {
        const p=await call<JiraProject>(route`/rest/api/3/project/${key}`, 'Get project');
        return { id: p.id, key: p.key, name: p.name };
      } catch(e) {
        if(e instanceof JiraError && e.status===404) return null;
        throw e;
      }
    },
    async createProject(p) {
      const res=await call<{ id: number | string; key: string }>(route`/rest/api/3/project`, 'Create project', {
        method: 'POST',
        body: { key: p.key, name: p.name, description: p.description, leadAccountId: p.leadAccountId, projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', assigneeType: 'UNASSIGNED' },
      });
      return { id: String(res.id), key: res.key, name: p.name };
    },
    async listProjects() {
      const res=await call<{ values: JiraProject[] }>(route`/rest/api/3/project/search?maxResults=100&orderBy=name`, 'List projects');
      return res.values.map((p) => ({ id: p.id, key: p.key, name: p.name }));
    },
    async issueTypes(projectKey) {
      const res=await call<{ issueTypes?: { id: string; name: string; subtask: boolean }[]; values?: { id: string; name: string; subtask: boolean }[] }>(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`, 'Issue types');
      return (res.issueTypes ?? res.values ?? []).map((t) => ({ id: t.id, name: t.name, subtask: t.subtask }));
    },
    async findTidemarkIssues(projectKey) {
      const out: { id: string; key: string; shipmentId?: string }[]=[];
      let nextPageToken: string | undefined;
      do {
        const res=await call<{ issues: { id: string; key: string; properties?: { tidemark?: { shipmentId?: string } } }[]; nextPageToken?: string }>(route`/rest/api/3/search/jql`, 'Search issues', {
          method: 'POST',
          body: { jql: `project = "${projectKey}" AND labels = tidemark ORDER BY key ASC`, fields: ['summary'], properties: ['tidemark'], maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) },
        });
        for(const i of res.issues) {
          const sid=i.properties?.tidemark?.shipmentId;
          out.push({ id: i.id, key: i.key, ...(sid ? { shipmentId: sid } : {}) });
        }
        nextPageToken=res.nextPageToken;
      } while(nextPageToken);
      return out;
    },
    async createIssues(list) {
      const refs: { id: string; key: string }[]=[];
      for(let i=0; i<list.length; i+=50) {
        const chunk=list.slice(i, i + 50);
        const res=await call<{ issues: { id: string; key: string }[]; errors?: { elementErrors?: { errorMessages?: string[]; errors?: Record<string, string> }; failedElementNumber?: number }[] }>(route`/rest/api/3/issue/bulk`, 'Create issues', {
          method: 'POST',
          body: {
            issueUpdates: chunk.map((n) => ({
              fields: { project: { id: n.projectId }, issuetype: { id: n.issueTypeId }, summary: n.summary, labels: n.labels, description: adf(n.description) },
              properties: n.properties,
            })),
          },
        });
        if(res.errors?.length) {
          const e=res.errors[0];
          const msg=[...(e?.elementErrors?.errorMessages ?? []), ...Object.values(e?.elementErrors?.errors ?? {})].join(' ');
          throw new JiraError(400, `Jira refused ${res.errors.length} of ${chunk.length} issues: ${msg}`);
        }
        refs.push(...res.issues.map((x) => ({ id: x.id, key: x.key })));
      }
      return refs;
    },
    async setLabels(issueKey, add, remove) {
      await call(route`/rest/api/3/issue/${issueKey}`, 'Update labels', { method: 'PUT', body: { update: { labels: [...remove.map((r) => ({ remove: r })), ...add.map((a) => ({ add: a }))] } } });
    },
    async setProperty(issueKey, key, value) {
      await call(route`/rest/api/3/issue/${issueKey}/properties/${key}`, 'Set issue property', { method: 'PUT', body: value });
    },
    async addComment(issueKey, text) {
      await call(route`/rest/api/3/issue/${issueKey}/comment`, 'Add comment', { method: 'POST', body: { body: adf(text) } });
    },
    async siteUrl() {
      return (await call<{ baseUrl: string }>(route`/rest/api/3/serverInfo`, 'Server info')).baseUrl.replace(/\/$/, '');
    },
    async getProperty(issueKey, key) {
      try {
        return (await call<{ value?: unknown }>(route`/rest/api/3/issue/${issueKey}/properties/${key}`, 'Get issue property')).value;
      } catch(e) {
        if(e instanceof JiraError && e.status===404) return undefined;
        throw e;
      }
    },

    // ----- Jira Service Management: /rest/servicedeskapi (scopes read/write:servicedesk-request, manage:servicedesk-customer) -----
    async listServiceDesks() {
      const res=await call<{ values: { id: string; projectKey: string; projectName: string }[] }>(route`/rest/servicedeskapi/servicedesk?limit=50`, 'List service desks');
      return res.values.map((d) => ({ id: String(d.id), projectKey: d.projectKey, projectName: d.projectName }));
    },
    async listRequestTypes(serviceDeskId) {
      const res=await call<{ values: { id: string; name: string }[] }>(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=100`, 'List request types');
      return res.values.map((t) => ({ id: String(t.id), name: t.name }));
    },
    async listOrganizations() {
      const out: Organization[]=[];
      for(let start=0; start<1000; start+=50) {
        const res=await call<{ values: Organization[]; isLastPage?: boolean }>(route`/rest/servicedeskapi/organization?start=${start}&limit=50`, 'List organizations');
        out.push(...res.values.map((o) => ({ id: String(o.id), name: o.name })));
        if(res.isLastPage!==false || res.values.length===0) break;
      }
      return out;
    },
    async createOrganization(name) {
      const o=await call<Organization>(route`/rest/servicedeskapi/organization`, 'Create organization', { method: 'POST', body: { name } });
      return { id: String(o.id), name: o.name };
    },
    async addOrganizationToServiceDesk(serviceDeskId, organizationId) {
      await call(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/organization`, 'Add organization to service desk', { method: 'POST', body: { organizationId: Number(organizationId) } });
    },
    async addUsersToOrganization(organizationId, accountIds) {
      await call(route`/rest/servicedeskapi/organization/${organizationId}/user`, 'Add users to organization', { method: 'POST', body: { accountIds } });
    },
    async organizationsOf(accountId) {
      const res=await call<{ values: Organization[] }>(route`/rest/servicedeskapi/organization?accountId=${accountId}&limit=50`, 'Organizations of user');
      return res.values.map((o) => ({ id: String(o.id), name: o.name }));
    },
    async createRequest(r) {
      const res=await call<{ issueId: string; issueKey: string }>(route`/rest/servicedeskapi/request`, 'Create customer request', {
        method: 'POST',
        body: { serviceDeskId: r.serviceDeskId, requestTypeId: r.requestTypeId, requestFieldValues: { summary: r.summary, description: r.description } },
      });
      return { id: String(res.issueId), key: res.issueKey };
    },
    async addRequestComment(issueKey, text, isPublic) {
      await call(route`/rest/servicedeskapi/request/${issueKey}/comment`, 'Comment on request', { method: 'POST', body: { body: text, public: isPublic } });
    },
  };
}
