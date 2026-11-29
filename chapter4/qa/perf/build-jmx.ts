// Generates the parameterised JMeter plan chapter4/qa/perf/aimrs_plan.jmx  (node chapter4/qa/perf/build-jmx.ts)
// One plan serves the load, stress and soak runs; only properties differ:
//   -JHOST -JPORT -JPROTOCOL  target (no default secrets; accounts come from CSV files)
//   -JUSERS     total virtual users (split 70% employee / 10% supervisor / 12% asset custodian / 4% management / 4% admin)
//   -JRAMP      ramp-up seconds    -JDURATION  run seconds    -JACCOUNTS_DIR  folder with the 5 account CSVs
// Each virtual user owns one account (every login bumps tokenVersion), logs in ONCE (Once Only Controller), extracts
// the JWT with a JSON Extractor, thinks 1-3 s between requests, and every sampler has a Response Assertion on status.
// A distinct X-Forwarded-For per thread stands in for each real user's own IP (the backend rate-limits per IP and the
// login route allows 10/min/IP); it needs TRUST_PROXY=1 on the target, as behind CICC's reverse proxy.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const prop = (t: string, name: string, v: string | number | boolean) =>
  `<${t} name="${name}">${x(String(v))}</${t}>`;
const str = (n: string, v: string | number) => prop('stringProp', n, v);
const bool = (n: string, v: boolean) => prop('boolProp', n, v);
const node = (inner: string) => `<hashTree>${inner}</hashTree>`;
const empty = '<hashTree/>';

function assertion(name: string, codeRegex: string) {
  return (
    `<ResponseAssertion guiclass="AssertionGui" testclass="ResponseAssertion" testname="${x(name)}" enabled="true">` +
    `<collectionProp name="Asserion.test_strings"><stringProp name="1">${x(codeRegex)}</stringProp></collectionProp>` +
    str('Assertion.custom_message', '') + str('Assertion.test_field', 'Assertion.response_code') +
    bool('Assertion.assume_success', false) + prop('intProp', 'Assertion.test_type', 1) +
    `</ResponseAssertion>${empty}`
  );
}
function jsonExtract(ref: string, path: string, def: string) {
  return (
    `<JSONPostProcessor guiclass="JSONPostProcessorGui" testclass="JSONPostProcessor" testname="extract ${x(ref)}" enabled="true">` +
    str('JSONPostProcessor.referenceNames', ref) + str('JSONPostProcessor.jsonPathExprs', path) +
    str('JSONPostProcessor.match_numbers', '1') + str('JSONPostProcessor.defaultValues', def) +
    `</JSONPostProcessor>${empty}`
  );
}
function http(label: string, method: string, path: string, expect: string, opts: { body?: string; post?: string } = {}) {
  const args = opts.body
    ? `<elementProp name="HTTPsampler.Arguments" elementType="Arguments"><collectionProp name="Arguments.arguments"><elementProp name="" elementType="HTTPArgument">${bool('HTTPArgument.always_encode', false)}${str('Argument.value', opts.body)}${str('Argument.metadata', '=')}</elementProp></collectionProp></elementProp>`
    : `<elementProp name="HTTPsampler.Arguments" elementType="Arguments"><collectionProp name="Arguments.arguments"/></elementProp>`;
  return (
    `<HTTPSamplerProxy guiclass="HttpTestSampleGui" testclass="HTTPSamplerProxy" testname="${x(label)}" enabled="true">` +
    args + str('HTTPSampler.path', path) + str('HTTPSampler.method', method) + bool('HTTPSampler.follow_redirects', true) +
    bool('HTTPSampler.use_keepalive', true) + bool('HTTPSampler.postBodyRaw', !!opts.body) +
    `</HTTPSamplerProxy>` + node(assertion(`${label} status`, expect) + (opts.post ?? ''))
  );
}
const ifCtl = (cond: string, inner: string) =>
  `<IfController guiclass="IfControllerPanel" testclass="IfController" testname="if ${x(cond)}" enabled="true">${str('IfController.condition', `\${__jexl3(${cond})}`)}${bool('IfController.evaluateAll', false)}${bool('IfController.useExpression', true)}</IfController>${node(inner)}`;
const share = (pct: number, inner: string, name: string) =>
  `<ThroughputController guiclass="ThroughputControllerGui" testclass="ThroughputController" testname="${x(name)}" enabled="true">${prop('intProp', 'ThroughputController.style', 1)}${bool('ThroughputController.perThread', true)}${prop('intProp', 'ThroughputController.maxThroughput', 1)}<FloatProperty><name>ThroughputController.percentThroughput</name><value>${pct}</value><savedValue>0.0</savedValue></FloatProperty></ThroughputController>${node(inner)}`;

const LOGIN_BODY = '{"emailOrEmployeeId":"${email}","password":"${password}"}';
// The account CSV sits INSIDE the Once Only Controller: a CSV Data Set reads one row per iteration of its parent,
// so placed at thread-group level it ate a new account every loop and stopped the thread when the file ran out.
const login = (csvCfg: string) =>
  `<OnceOnlyController guiclass="OnceOnlyControllerGui" testclass="OnceOnlyController" testname="login once per user" enabled="true"/>` +
  node(csvCfg + http('00 login', 'POST', '/api/v1/auth/login', '^200$', { body: LOGIN_BODY, post: jsonExtract('token', '$.data.accessToken', 'NO_TOKEN') }));

function group(name: string, share_: number, group_id: number, csv: string, flow: string) {
  // BeanShell, not __jexl3: JMeter splits function arguments on commas, which Math.max(a,b) would contain.
  const threads = `\${__BeanShell(Math.round(\${__P(USERS,50)}*${share_}))}`;
  const tg =
    `<ThreadGroup guiclass="ThreadGroupGui" testclass="ThreadGroup" testname="${x(name)}" enabled="true">` +
    str('ThreadGroup.on_sample_error', 'continue') +
    `<elementProp name="ThreadGroup.main_controller" elementType="LoopController" guiclass="LoopControlPanel" testclass="LoopController">${bool('LoopController.continue_forever', false)}${str('LoopController.loops', -1)}</elementProp>` +
    str('ThreadGroup.num_threads', threads) + str('ThreadGroup.ramp_time', '${__P(RAMP,60)}') +
    bool('ThreadGroup.scheduler', true) + str('ThreadGroup.duration', '${__P(DURATION,900)}') + str('ThreadGroup.delay', '0') +
    bool('ThreadGroup.same_user_on_next_iteration', true) + `</ThreadGroup>`;
  const csvCfg =
    `<CSVDataSet guiclass="TestBeanGUI" testclass="CSVDataSet" testname="${x(csv)}" enabled="true">` +
    str('delimiter', ',') + str('fileEncoding', 'UTF-8') + str('filename', `\${__P(ACCOUNTS_DIR,accounts)}/${csv}`) +
    bool('ignoreFirstLine', true) + bool('quotedData', false) + bool('recycle', false) + str('shareMode', 'shareMode.all') +
    bool('stopThread', true) + str('variableNames', 'email,password') + `</CSVDataSet>${empty}`;
  const headers =
    `<HeaderManager guiclass="HeaderPanel" testclass="HeaderManager" testname="headers" enabled="true"><collectionProp name="HeaderManager.headers">` +
    [['Content-Type', 'application/json'], ['Accept', 'application/json'], ['Authorization', 'Bearer ${token}'],
     ['X-Forwarded-For', `10.${group_id}.\${__jexl3(\${__threadNum} % 250,)}.1`]]
      .map(([n, v]) => `<elementProp name="" elementType="Header">${str('Header.name', n)}${str('Header.value', v)}</elementProp>`).join('') +
    `</collectionProp></HeaderManager>${empty}`;
  const think =
    `<UniformRandomTimer guiclass="UniformRandomTimerGui" testclass="UniformRandomTimer" testname="think time 1-3 s" enabled="true">${str('ConstantTimer.delay', 1000)}${str('RandomTimer.range', 2000)}</UniformRandomTimer>${empty}`;
  return tg + node(headers + think + login(csvCfg) + flow);
}

// --- flows ------------------------------------------------------------------------------------------------------------
const employee =
  http('E1 catalogue', 'GET', '/api/v1/assets/catalogue/items?limit=20', '^200$') +
  http('E2 submit requisition', 'POST', '/api/v1/requisitions', '^201$', {
    body: '{"requisitionType":"new","justification":"JMETER_TEST requisition ${__UUID}","requiredDate":"${__time(yyyy-MM-dd,)}T00:00:00.000Z","items":[{"assetType":"ICT","assetClass":"PPE","itemDescription":"JMETER_TEST laptop","quantity":1}]}',
    post: jsonExtract('reqId', '$.data.id', 'NONE'),
  }) +
  ifCtl('"${reqId}" != "NONE"', http('E3 requisition status', 'GET', '/api/v1/requisitions/${reqId}', '^200$'));
const supervisor =
  http('S1 pending approvals', 'GET', '/api/v1/requisitions?status=pending_supervisor&limit=5', '^200$', { post: jsonExtract('pendingId', '$.data.data[0].id', 'NONE') }) +
  ifCtl('"${pendingId}" != "NONE"', http('S2 approve requisition', 'POST', '/api/v1/requisitions/${pendingId}/approve', '^200$', { body: '{"comments":"JMETER_TEST approve"}' }));
const custodian =
  http('C1 inventory dashboard', 'GET', '/api/v1/assets/stats', '^200$') +
  http('C2 QR lookup', 'GET', '/api/v1/assets/tag-lookup?value=QR-LT-${__Random(1,2000)}', '^200$') +
  share(10, http('R1 report asset master list (PDF)', 'POST', '/api/v1/reports/generate', '^200$', { body: '{"reportType":"ASSET_MASTER_LIST","format":"PDF"}' }), 'report 10% of iterations');
const management =
  http('M1 requisition stats', 'GET', '/api/v1/requisitions/stats', '^200$') +
  http('M2 audit log', 'GET', '/api/v1/audit?limit=20', '^200$') +
  share(10, http('R2 report requisition history (Excel)', 'POST', '/api/v1/reports/generate', '^200$', { body: '{"reportType":"REQUISITION_HISTORY","format":"Excel"}' }), 'report 10% of iterations');
const admin =
  http('A1 admin dashboard', 'GET', '/api/v1/admin/dashboard-stats', '^200$') +
  http('A2 audit log', 'GET', '/api/v1/audit?limit=20', '^200$');

const defaults =
  `<ConfigTestElement guiclass="HttpDefaultsGui" testclass="ConfigTestElement" testname="target" enabled="true">` +
  `<elementProp name="HTTPsampler.Arguments" elementType="Arguments"><collectionProp name="Arguments.arguments"/></elementProp>` +
  str('HTTPSampler.domain', '${__P(HOST,localhost)}') + str('HTTPSampler.port', '${__P(PORT,3101)}') +
  str('HTTPSampler.protocol', '${__P(PROTOCOL,http)}') + str('HTTPSampler.connect_timeout', '10000') + str('HTTPSampler.response_timeout', '60000') +
  `</ConfigTestElement>${empty}`;

const plan =
  `<?xml version="1.0" encoding="UTF-8"?><jmeterTestPlan version="1.2" properties="5.0" jmeter="5.6.3"><hashTree>` +
  `<TestPlan guiclass="TestPlanGui" testclass="TestPlan" testname="AIMRS load plan" enabled="true">${bool('TestPlan.functional_mode', false)}${bool('TestPlan.serialize_threadgroups', false)}` +
  `<elementProp name="TestPlan.user_defined_variables" elementType="Arguments" guiclass="ArgumentsPanel" testclass="Arguments"><collectionProp name="Arguments.arguments"/></elementProp></TestPlan>` +
  node(
    defaults +
      group('Employee', 0.7, 1, 'employees.csv', employee) +
      group('Supervisor', 0.1, 2, 'supervisors.csv', supervisor) +
      group('Asset Custodian', 0.12, 3, 'custodians.csv', custodian) +
      group('Management', 0.04, 4, 'management.csv', management) +
      group('Administrator', 0.04, 5, 'admins.csv', admin),
  ) + `</hashTree></jmeterTestPlan>`;

writeFileSync(join(here, 'aimrs_plan.jmx'), plan);
console.log('wrote aimrs_plan.jmx', plan.length, 'bytes');
