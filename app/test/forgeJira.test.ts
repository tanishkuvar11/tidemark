// bug-003: the Forge REST adapter had no tests (coverage measured packages/core only). These tests pin
// every path, method and body Tidemark sends to Jira and JSM, with @forge/api mocked.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Call={ as: 'user' | 'app'; path: string; method: string; body?: unknown };
const calls: Call[]=[];
let responses: { status: number; body?: unknown }[]=[];

function respond(as: 'user' | 'app') {
  return {
    requestJira: async (path: string, init: { method: string; body?: string }) => {
      calls.push({ as, path, method: init.method, ...(init.body!==undefined ? { body: JSON.parse(init.body) } : {}) });
      const r=responses.shift() ?? { status: 200, body: {} };
      const text=r.body===undefined ? '' : JSON.stringify(r.body);
      return { ok: r.status>=200 && r.status<300, status: r.status, text: async () => text };
    },
  };
}

vi.mock('@forge/api', () => ({
  default: { asUser: () => respond('user'), asApp: () => respond('app') },
  // Same contract as Forge's route: interpolated values are URL-encoded.
  route: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((acc, s, i) => acc + s + (i<values.length ? encodeURIComponent(String(values[i])) : ''), ''),
}));

const { forgeJira }=await import('../src/jira/forgeJira');
const { JiraError }=await import('../src/jira/port');

beforeEach(() => {
  calls.length=0;
  responses=[];
});

describe('bug-003 forgeJira: Jira platform', () => {
  it('uses the chosen identity and returns null for a missing project', async () => {
    responses=[{ status: 404, body: { errorMessages: ['No project could be found with key \'NOPE\'.'] } }];
    expect(await forgeJira('app').getProject('NOPE')).toBeNull();
    expect(calls[0]).toMatchObject({ as: 'app', path: '/rest/api/3/project/NOPE', method: 'GET' });
  });

  it('turns Jira errors into JiraError with the messages Jira gave', async () => {
    responses=[{ status: 400, body: { errorMessages: ['Bad'], errors: { key: 'Key taken' } } }];
    const e=await forgeJira('user').createProject({ key: 'TDM', name: 'Tidemark Demo', leadAccountId: 'a1', description: 'd' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(JiraError);
    expect((e as InstanceType<typeof JiraError>).status).toBe(400);
    expect((e as Error).message).toBe('Create project failed (400): Bad Key taken');
    expect(calls[0]?.body).toMatchObject({ key: 'TDM', projectTypeKey: 'software', leadAccountId: 'a1' });
  });

  it('pages through search/jql with nextPageToken and reads the tidemark property', async () => {
    responses=[
      { status: 200, body: { issues: [{ id: '1', key: 'TDM-1', properties: { tidemark: { shipmentId: 'S1' } } }], nextPageToken: 'p2' } },
      { status: 200, body: { issues: [{ id: '2', key: 'TDM-2' }] } },
    ];
    expect(await forgeJira('user').findTidemarkIssues('TDM')).toEqual([{ id: '1', key: 'TDM-1', shipmentId: 'S1' }, { id: '2', key: 'TDM-2' }]);
    expect(calls.map((c) => [c.method, c.path])).toEqual([['POST', '/rest/api/3/search/jql'], ['POST', '/rest/api/3/search/jql']]);
    expect(calls[0]?.body).toMatchObject({ jql: 'project = "TDM" AND labels = tidemark ORDER BY key ASC', properties: ['tidemark'] });
    expect(calls[1]?.body).toMatchObject({ nextPageToken: 'p2' });
  });

  it('bulk-creates in chunks of 50 and reports element errors', async () => {
    const mk=(i: number) => ({ projectId: '10', issueTypeId: '2', summary: `S${i}`, labels: ['tidemark'], description: 'd', properties: [{ key: 'tidemark', value: { shipmentId: `S${i}` } }] });
    responses=[{ status: 201, body: { issues: Array.from({ length: 50 }, (_, i) => ({ id: String(i), key: `TDM-${i + 1}` })) } }, { status: 201, body: { issues: [{ id: '50', key: 'TDM-51' }] } }];
    const refs=await forgeJira('user').createIssues(Array.from({ length: 51 }, (_, i) => mk(i)));
    expect(refs).toHaveLength(51);
    expect(calls.map((c) => (c.body as { issueUpdates: unknown[] }).issueUpdates.length)).toEqual([50, 1]);
    responses=[{ status: 201, body: { issues: [], errors: [{ elementErrors: { errorMessages: ['Summary too long'] }, failedElementNumber: 0 }] } }];
    await expect(forgeJira('user').createIssues([mk(1)])).rejects.toThrow('Jira refused 1 of 1 issues: Summary too long');
  });

  it('labels, properties (404 -> undefined) and ADF comments', async () => {
    responses=[{ status: 204 }, { status: 200 }, { status: 404, body: { errorMessages: ['nope'] } }, { status: 200, body: { value: { posted: ['a'] } } }, { status: 201, body: {} }];
    const j=forgeJira('app');
    await j.setLabels('TDM-1', ['dd-billed'], ['dd-running']);
    await j.setProperty('TDM-1', 'tidemark-warnings', { posted: [] });
    expect(await j.getProperty('TDM-1', 'tidemark-warnings')).toBeUndefined();
    expect(await j.getProperty('TDM-1', 'tidemark-warnings')).toEqual({ posted: ['a'] });
    await j.addComment('TDM-1', 'line one\nline two');
    expect(calls[0]).toMatchObject({ method: 'PUT', path: '/rest/api/3/issue/TDM-1', body: { update: { labels: [{ remove: 'dd-running' }, { add: 'dd-billed' }] } } });
    expect(calls[1]).toMatchObject({ method: 'PUT', path: '/rest/api/3/issue/TDM-1/properties/tidemark-warnings', body: { posted: [] } });
    expect(calls[4]).toMatchObject({ method: 'POST', path: '/rest/api/3/issue/TDM-1/comment', body: { body: { type: 'doc', version: 1 } } });
  });
});

describe('bug-003 forgeJira: Jira Service Management', () => {
  it('service desks, request types and organizations (paged)', async () => {
    responses=[
      { status: 200, body: { values: [{ id: 1, projectKey: 'TCS', projectName: 'Tidemark Customer Service' }] } },
      { status: 200, body: { values: [{ id: 2, name: 'Ask a question' }] } },
      { status: 200, body: { values: Array.from({ length: 50 }, (_, i) => ({ id: i, name: `O${i}` })), isLastPage: false } },
      { status: 200, body: { values: [{ id: 50, name: 'O50' }], isLastPage: true } },
    ];
    const j=forgeJira('user');
    expect(await j.listServiceDesks()).toEqual([{ id: '1', projectKey: 'TCS', projectName: 'Tidemark Customer Service' }]);
    expect(await j.listRequestTypes('1')).toEqual([{ id: '2', name: 'Ask a question' }]);
    expect(await j.listOrganizations()).toHaveLength(51);
    expect(calls.map((c) => c.path)).toEqual(['/rest/servicedeskapi/servicedesk?limit=50', '/rest/servicedeskapi/servicedesk/1/requesttype?limit=100', '/rest/servicedeskapi/organization?start=0&limit=50', '/rest/servicedeskapi/organization?start=50&limit=50']);
  });

  it('organization writes and the per-account lookup (account id is URL-encoded)', async () => {
    responses=[{ status: 201, body: { id: 7, name: 'Brightmart Retail' } }, { status: 204 }, { status: 204 }, { status: 200, body: { values: [{ id: 7, name: 'Brightmart Retail' }] } }];
    const j=forgeJira('app');
    expect(await j.createOrganization('Brightmart Retail')).toEqual({ id: '7', name: 'Brightmart Retail' });
    await j.addOrganizationToServiceDesk('1', '7');
    await j.addUsersToOrganization('7', ['acc:1/2']);
    expect(await j.organizationsOf('acc:1/2')).toEqual([{ id: '7', name: 'Brightmart Retail' }]);
    expect(calls[1]).toMatchObject({ method: 'POST', path: '/rest/servicedeskapi/servicedesk/1/organization', body: { organizationId: 7 } });
    expect(calls[2]).toMatchObject({ method: 'POST', path: '/rest/servicedeskapi/organization/7/user', body: { accountIds: ['acc:1/2'] } });
    expect(calls[3]?.path).toBe('/rest/servicedeskapi/organization?accountId=acc%3A1%2F2&limit=50');
  });

  it('customer requests and public/internal comments', async () => {
    responses=[{ status: 201, body: { issueId: '10050', issueKey: 'TCS-1' } }, { status: 201, body: {} }];
    const j=forgeJira('user');
    expect(await j.createRequest({ serviceDeskId: '1', requestTypeId: '2', summary: 'D&D dispute', description: 'why' })).toEqual({ id: '10050', key: 'TCS-1' });
    await j.addRequestComment('TCS-1', 'We are reviewing', true);
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/rest/servicedeskapi/request', body: { serviceDeskId: '1', requestTypeId: '2', requestFieldValues: { summary: 'D&D dispute', description: 'why' } } });
    expect(calls[1]).toMatchObject({ method: 'POST', path: '/rest/servicedeskapi/request/TCS-1/comment', body: { body: 'We are reviewing', public: true } });
  });
});
