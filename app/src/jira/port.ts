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

export function createFakeJira(opts: { canCreateProjects?: boolean; existingProjects?: JiraProject[] }={}): JiraPort & { comments: Map<string, string[]>; labels: Map<string, Set<string>>; props: Map<string, unknown> } {
  const projects=new Map<string, JiraProject>((opts.existingProjects ?? []).map((p) => [p.key, p]));
  const issues: (JiraIssueRef & { projectId: string; summary: string; shipmentId?: string })[]=[];
  const labels=new Map<string, Set<string>>();
  const props=new Map<string, unknown>();
  const comments=new Map<string, string[]>();
  let nextProject=10000;
  let nextIssue=10000;
  const counters=new Map<string, number>();
  return {
    comments,
    labels,
    props,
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
  };
}
