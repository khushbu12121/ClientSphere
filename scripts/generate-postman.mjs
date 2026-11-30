// Generates docs/api/ClientSphere.postman_collection.json from docs/api/openapi.yaml.
// Run: npm run docs:postman   (no network needed)
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(new URL("../apps/api/package.json", import.meta.url));
const { parse } = require("yaml");

const spec = parse(readFileSync(new URL("../docs/api/openapi.yaml", import.meta.url), "utf8"));
const folders = new Map();
const deref = (o) => (o && o.$ref ? o.$ref.split("/").slice(1).reduce((a, k) => a[k], spec) : o);

for (const [path, item] of Object.entries(spec.paths)) {
  const shared = (item.parameters ?? []).map(deref);
  for (const method of ["get", "post", "put", "patch", "delete"]) {
    const op = item[method];
    if (!op) continue;
    const params = [...shared, ...(op.parameters ?? []).map(deref)];
    const rawPath = path.replace(/\{(\w+)\}/g, ":$1").replace(/^\//, "");
    const query = params.filter((p) => p.in === "query").map((p) => ({ key: p.name, value: p.schema?.example?.toString() ?? "", disabled: true, description: p.description ?? "" }));
    const variable = params.filter((p) => p.in === "path").map((p) => ({ key: p.name, value: p.schema?.example ?? "" }));
    const header = [];
    if (params.some((p) => p.name === "x-requested-with")) header.push({ key: "x-requested-with", value: "ClientSphere" });
    if (params.some((p) => p.name === "Idempotency-Key")) header.push({ key: "Idempotency-Key", value: "{{$guid}}" });
    if (params.some((p) => p.name === "x-cs-signature")) header.push({ key: "x-cs-signature", value: "t=<unix>,v1=<hmac>", description: "Compute with the signing helper — see docs/integrations" });
    const content = op.requestBody?.content?.["application/json"];
    const example = content?.example;
    const request = {
      method: method.toUpperCase(),
      header: example !== undefined || content ? [{ key: "Content-Type", value: "application/json" }, ...header] : header,
      url: { raw: `{{baseUrl}}/${rawPath}`, host: ["{{baseUrl}}"], path: rawPath.split("/"), query, variable },
      description: [op.description, op["x-permission"] ? `Permission: ${op["x-permission"]}` : ""].filter(Boolean).join("\n\n"),
    };
    if (content) request.body = { mode: "raw", raw: JSON.stringify(example ?? {}, null, 2) };
    if (Array.isArray(op.security) && op.security.length === 0) request.auth = { type: "noauth" };
    const entry = { name: `${method.toUpperCase()} /${rawPath} — ${op.summary}`, request };
    if (path === "/auth/login") {
      entry.event = [{ listen: "test", script: { type: "text/javascript", exec: [
        "// Saves the access token so every other request is authenticated.",
        "const body = pm.response.json();",
        "if (body.accessToken) { pm.collectionVariables.set('accessToken', body.accessToken); }",
        "pm.test('logged in', () => pm.response.to.have.status(200));",
      ] } }];
    }
    const tag = op.tags?.[0] ?? "Other";
    if (!folders.has(tag)) folders.set(tag, []);
    folders.get(tag).push(entry);
  }
}

const collection = {
  info: {
    name: "ClientSphere CRM API (local)",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    description: "Generated from docs/api/openapi.yaml. 1) Run Auth → POST /auth/login (token is saved automatically). 2) Call any other request. Local only — synthetic demo data.",
  },
  auth: { type: "bearer", bearer: [{ key: "token", value: "{{accessToken}}", type: "string" }] },
  variable: [
    { key: "baseUrl", value: "http://localhost:4100/api/v1" },
    { key: "accessToken", value: "" },
  ],
  item: [...folders].map(([name, item]) => ({ name, item })),
};
writeFileSync(new URL("../docs/api/ClientSphere.postman_collection.json", import.meta.url), JSON.stringify(collection, null, 2) + "\n");
console.log(`Postman collection: ${collection.item.reduce((n, f) => n + f.item.length, 0)} requests in ${collection.item.length} folders`);
