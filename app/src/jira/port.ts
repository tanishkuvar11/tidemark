// Jira operations Tidemark needs, behind an interface so services stay testable without Jira.

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}

export interface JiraIssueRef {
  id: string;
  key: string;
}

export interface NewIssue {
  projectId: string;
  issueTypeId: string;
  summary: string;
  labels: string[];
  /** Plain text; converted to Atlassian Document Format by the implementation. */
  description: string;
  properties: { key: string; value: unknown }[];
}

export interface JiraPort {
  getProject(key: string): Promise<JiraProject | null>;
  /** Creates a company-managed Kanban software project. Needs Jira admin rights. */
  createProject(p: { key: string; name: string; leadAccountId: string; description: string }): Promise<JiraProject>;
  listProjects(): Promise<JiraProject[]>;
  issueTypes(projectKey: string): Promise<{ id: string; name: string; subtask: boolean }[]>;
  /** Issues in the project labelled `tidemark`, with the shipment id from their `tidemark` property. */
  findTidemarkIssues(projectKey: string): Promise<(JiraIssueRef & { shipmentId?: string })[]>;
  /** Creates issues (the implementation batches 50 per request). Returns refs in input order. */
  createIssues(issues: NewIssue[]): Promise<JiraIssueRef[]>;
  setLabels(issueKey: string, add: string[], remove: string[]): Promise<void>;
  setProperty(issueKey: string, key: string, value: unknown): Promise<void>;
  addComment(issueKey: string, text: string): Promise<void>;
  getProperty(issueKey: string, key: string): Promise<unknown>;
  /** The site's base URL (e.g. https://acme.atlassian.net), for links back into Jira. */
  siteUrl(): Promise<string>;

  // ----- Jira Service Management (customer portal) -----
  listServiceDesks(): Promise<ServiceDesk[]>;
  listRequestTypes(serviceDeskId: string): Promise<{ id: string; name: string }[]>;
  listOrganizations(): Promise<Organization[]>;
  createOrganization(name: string): Promise<Organization>;
  addOrganizationToServiceDesk(serviceDeskId: string, organizationId: string): Promise<void>;
  addUsersToOrganization(organizationId: string, accountIds: string[]): Promise<void>;
  /** Organizations an account belongs to (how Tidemark knows which customer a portal user is). */
  organizationsOf(accountId: string): Promise<Organization[]>;
  /** Raises a customer request; as the calling customer when the port runs as the user. */
  createRequest(r: { serviceDeskId: string; requestTypeId: string; summary: string; description: string }): Promise<JiraIssueRef>;
  /** Comment on a customer request. Public comments are visible to (and notify) the customer. */
  addRequestComment(issueKey: string, text: string, isPublic: boolean): Promise<void>;
}

export interface ServiceDesk {
  id: string;
  projectKey: string;
  projectName: string;
}

export interface Organization {
  id: string;
  name: string;
}

export class JiraError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Atlassian Document Format for plain paragraphs (blank lines separate paragraphs). */
export function adf(text: string) {
  return {
    type: 'doc',
    version: 1,
    content: text.split(/\n{2,}/).map((para) => ({ type: 'paragraph', content: para.split('\n').flatMap((line, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(line ? [{ type: 'text', text: line }] : [])]) })),
  };
}

// ---------- in-memory fake (tests and harness) ----------

export interface FakeJiraState {
  comments: Map<string, string[]>;
  labels: Map<string, Set<string>>;
  props: Map<string, unknown>;
  organizations: Map<string, Organization & { members: Set<string>; serviceDesks: Set<string> }>;
  requests: { key: string; serviceDeskId: string; requestTypeId: string; summary: string; description: string; reporter: string }[];
  requestComments: Map<string, { text: string; isPublic: boolean }[]>;
  failRequests: boolean;
  /** Every Jira Service Management call fails (an outage or a revoked scope). */
  jsmDown: boolean;
  /** A view of the same state acting as one account (models asUser calls from a portal customer). */
  asAccount(accountId: string): JiraPort;
}

/** In-memory Jira + JSM for tests and the harness. */
export function createFakeJira(opts: { canCreateProjects?: boolean; existingProjects?: JiraProject[]; serviceDesks?: ServiceDesk[]; requestTypes?: { id: string; name: string }[] }={}): JiraPort & FakeJiraState {
  const projects=new Map<string, JiraProject>((opts.existingProjects ?? []).map((p) => [p.key, p]));
  const issues: (JiraIssueRef & { projectId: string; summary: string; shipmentId?: string })[]=[];
  const labels=new Map<string, Set<string>>();
  const props=new Map<string, unknown>();
  const comments=new Map<string, string[]>();
  const organizations: FakeJiraState['organizations']=new Map();
  const requests: FakeJiraState['requests']=[];
  const requestComments: FakeJiraState['requestComments']=new Map();
  const serviceDesks=opts.serviceDesks ?? [];
  const requestTypes=opts.requestTypes ?? [{ id: '10', name: 'Emailed request' }, { id: '11', name: 'Raise a D&D dispute' }];
  let nextOrg=1;
  const reqCounters=new Map<string, number>();
  let nextProject=10000;
  let nextIssue=10000;
  const counters=new Map<string, number>();
  const make=(actingAs: string): JiraPort & FakeJiraState => ({
    comments,
    labels,
    props,
    organizations,
    requests,
    requestComments,
    get failRequests() {
      return state.failRequests;
    },
    set failRequests(v: boolean) {
      state.failRequests=v;
    },
    get jsmDown() {
      return state.jsmDown;
    },
    set jsmDown(v: boolean) {
      state.jsmDown=v;
    },
    asAccount: (accountId: string) => make(accountId),
    async getProject(key) {
      return projects.get(key) ?? null;
    },
    async createProject(p) {
      if(opts.canCreateProjects===false) throw new JiraError(403, 'You do not have permission to create projects.');
      if(projects.has(p.key)) throw new JiraError(400, `A project with key ${p.key} already exists.`);
      const proj={ id: String(nextProject++), key: p.key, name: p.name };
      projects.set(p.key, proj);
      return proj;
    },
    async listProjects() {
      return [...projects.values()];
    },
    async issueTypes() {
      return [{ id: '1', name: 'Epic', subtask: false }, { id: '2', name: 'Task', subtask: false }, { id: '3', name: 'Subtask', subtask: true }];
    },
    async findTidemarkIssues(projectKey) {
      const p=projects.get(projectKey);
      return issues.filter((i) => i.projectId===p?.id && labels.get(i.key)?.has('tidemark')).map(({ id, key, shipmentId }) => ({ id, key, ...(shipmentId ? { shipmentId } : {}) }));
    },
    async createIssues(list) {
      return list.map((n) => {
        const proj=[...projects.values()].find((p) => p.id===n.projectId);
        if(!proj) throw new JiraError(400, 'Unknown project');
        const seq=(counters.get(proj.key) ?? 0) + 1;
        counters.set(proj.key, seq);
        const ref={ id: String(nextIssue++), key: `${proj.key}-${seq}` };
        const shipmentId=(n.properties.find((x) => x.key==='tidemark')?.value as { shipmentId?: string } | undefined)?.shipmentId;
        issues.push({ ...ref, projectId: n.projectId, summary: n.summary, ...(shipmentId ? { shipmentId } : {}) });
        labels.set(ref.key, new Set(n.labels));
        for(const p of n.properties) props.set(`${ref.key}:${p.key}`, p.value);
        return ref;
      });
    },
    async setLabels(key, add, remove) {
      const set=labels.get(key) ?? new Set<string>();
      for(const r of remove) set.delete(r);
      for(const a of add) set.add(a);
      labels.set(key, set);
    },
    async setProperty(key, k, v) {
      props.set(`${key}:${k}`, v);
    },
    async addComment(key, text) {
      comments.set(key, [...(comments.get(key) ?? []), text]);
    },
    async getProperty(key, k) {
      return props.get(`${key}:${k}`);
    },
    async siteUrl() {
      return 'https://tidemark-demo.example.net';
    },
    async listServiceDesks() {
      jsmUp();
      return serviceDesks;
    },
    async listRequestTypes(serviceDeskId) {
      jsmUp();
      if(!serviceDesks.some((d) => d.id===serviceDeskId)) throw new JiraError(404, 'Service desk not found');
      return requestTypes;
    },
    async listOrganizations() {
      jsmUp();
      return [...organizations.values()].map(({ id, name }) => ({ id, name }));
    },
    async createOrganization(name) {
      jsmUp();
      if([...organizations.values()].some((o) => o.name===name)) throw new JiraError(400, 'An organization with this name already exists.');
      const o={ id: String(nextOrg++), name, members: new Set<string>(), serviceDesks: new Set<string>() };
      organizations.set(o.id, o);
      return { id: o.id, name };
    },
    async addOrganizationToServiceDesk(serviceDeskId, organizationId) {
      jsmUp();
      const o=organizations.get(organizationId);
      if(!o) throw new JiraError(404, 'Organization not found');
      o.serviceDesks.add(serviceDeskId);
    },
    async addUsersToOrganization(organizationId, accountIds) {
      jsmUp();
      const o=organizations.get(organizationId);
      if(!o) throw new JiraError(404, 'Organization not found');
      for(const a of accountIds) o.members.add(a);
    },
    async organizationsOf(accountId) {
      jsmUp();
      return [...organizations.values()].filter((o) => o.members.has(accountId)).map(({ id, name }) => ({ id, name }));
    },
    async createRequest(r) {
      jsmUp();
      if(state.failRequests) throw new JiraError(503, 'Service desk unavailable');
      const desk=serviceDesks.find((d) => d.id===r.serviceDeskId);
      if(!desk) throw new JiraError(404, 'Service desk not found');
      const seq=(reqCounters.get(desk.projectKey) ?? 0) + 1;
      reqCounters.set(desk.projectKey, seq);
      const key=`${desk.projectKey}-${seq}`;
      requests.push({ key, ...r, reporter: actingAs });
      return { id: String(90000 + requests.length), key };
    },
    async addRequestComment(key, text, isPublic) {
      jsmUp();
      if(state.failRequests) throw new JiraError(503, 'Service desk unavailable');
      if(!requests.some((x) => x.key===key)) throw new JiraError(404, 'Request not found');
      requestComments.set(key, [...(requestComments.get(key) ?? []), { text, isPublic }]);
    },
  });
  const state={ failRequests: false, jsmDown: false };
  const jsmUp=() => {
    if(state.jsmDown) throw new JiraError(503, 'Jira Service Management is unavailable');
  };
  return make('app');
}
