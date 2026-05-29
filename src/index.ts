import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-depsdev-project-package-versions";
const VERSION = "0.1.0";
const SUBJECT_KIND = "depsdev.project.package-version";
const DEFAULT_API_URL = "https://api.deps.dev/v3";
const DEFAULT_WEB_URL = "https://deps.dev";

interface Config {
  apiUrl: string;
  webUrl: string;
  project: string;
  query?: string;
  limit: number;
}

interface VersionKey {
  system?: string;
  name?: string;
  version?: string;
}

interface Provenance {
  sourceRepository?: string;
  commit?: string;
  url?: string;
  verified?: boolean;
  type?: string;
}

interface ProjectPackageVersion {
  versionKey?: VersionKey;
  relationType?: string;
  relationProvenance?: string;
  slsaProvenances?: Provenance[];
  attestations?: Provenance[];
}

interface ProjectPackageVersionsResponse {
  versions?: ProjectPackageVersion[];
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function normalizeProject(raw: string): string {
  const trimmed = raw.trim().replace(/^https?:\/\//, "").replace(/\.git$/, "").replace(/^\/+|\/+$/g, "");
  const parts = trimmed.split("/").filter(Boolean);
  if (parts.length === 2) return `github.com/${parts[0]}/${parts[1]}`;
  if (parts.length >= 3) return parts.slice(0, 3).join("/");
  throw new Error("DEPSDEV_PROJECT is required");
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readConfig(): Config {
  const project = optionalEnv("DEPSDEV_PROJECT");
  if (!project) throw new Error("DEPSDEV_PROJECT is required");
  return {
    apiUrl: normalizeBaseUrl(optionalEnv("DEPSDEV_API_URL"), DEFAULT_API_URL),
    webUrl: normalizeBaseUrl(optionalEnv("DEPSDEV_WEB_URL"), DEFAULT_WEB_URL),
    project: normalizeProject(project),
    query: optionalEnv("DEPSDEV_QUERY"),
    limit: readPositiveInt(optionalEnv("DEPSDEV_LIMIT"), 100, 1500),
  };
}

function projectPackageVersionsPath(project: string): string {
  return `/projects/${encodeURIComponent(normalizeProject(project))}:packageversions`;
}

function keyParts(config: Config, mapping: ProjectPackageVersion): Required<VersionKey> {
  return {
    system: (mapping.versionKey?.system ?? "UNKNOWN").toUpperCase(),
    name: mapping.versionKey?.name ?? config.project,
    version: mapping.versionKey?.version ?? "unknown",
  };
}

function mappingSubjectId(project: string, mapping: ProjectPackageVersion): string {
  const key = keyParts({ apiUrl: "", webUrl: "", project, limit: 100 }, mapping);
  return `${SUBJECT_KIND}:${normalizeProject(project)}:${key.system}:${key.name}:${key.version}`;
}

function parseMappingId(id: string): { project: string; system: string; packageName: string; version: string } {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const parts = raw.split(":");
  if (parts.length < 4) throw new Error(`expected id '${SUBJECT_KIND}:<project>:<system>:<package>:<version>', got '${id}'`);
  const [project, system, packageName, ...versionParts] = parts;
  const version = versionParts.join(":");
  if (!project || !system || !packageName || !version) throw new Error(`expected id '${SUBJECT_KIND}:<project>:<system>:<package>:<version>', got '${id}'`);
  return { project: normalizeProject(project), system: system.toUpperCase(), packageName, version };
}

function verifiedAttestations(mapping: ProjectPackageVersion): Provenance[] {
  return (mapping.attestations ?? mapping.slsaProvenances ?? []).filter((attestation) => attestation.verified === true);
}

function nativeStatus(mapping: ProjectPackageVersion): string {
  if (verifiedAttestations(mapping).length > 0) return "verified-attestation";
  if (mapping.relationProvenance === "SLSA_ATTESTATION") return "attestation-unverified";
  if (mapping.relationProvenance === "UNVERIFIED_METADATA") return "unverified-metadata";
  return (mapping.relationProvenance ?? "mapped").toLowerCase();
}

function statusFromMapping(mapping: ProjectPackageVersion): SubjectStatus {
  if (verifiedAttestations(mapping).length > 0) return "done";
  if (mapping.relationProvenance === "UNVERIFIED_METADATA") return "in-progress";
  return "ready";
}

function priorityFromMapping(mapping: ProjectPackageVersion): number {
  if (verifiedAttestations(mapping).length > 0) return 1;
  if (mapping.relationProvenance === "UNVERIFIED_METADATA") return 3;
  return 2;
}

function labelsFromMapping(config: Config, mapping: ProjectPackageVersion): string[] {
  const key = keyParts(config, mapping);
  const labels = new Set<string>([config.project, key.system, key.name, key.version, nativeStatus(mapping)]);
  if (mapping.relationType) labels.add(`relation:${mapping.relationType}`);
  if (mapping.relationProvenance) labels.add(`provenance:${mapping.relationProvenance}`);
  return [...labels];
}

function webUrl(config: Config, mapping: ProjectPackageVersion): string {
  const key = keyParts(config, mapping);
  return `${config.webUrl}/${key.system.toLowerCase()}/${encodeURIComponent(key.name)}/v/${encodeURIComponent(key.version)}`;
}

function subjectFromMapping(config: Config, mapping: ProjectPackageVersion, fetchedAt = new Date().toISOString()): Subject {
  const key = keyParts(config, mapping);
  const verified = verifiedAttestations(mapping);
  return {
    id: mappingSubjectId(config.project, mapping),
    kind: SUBJECT_KIND,
    title: `deps.dev ${config.project} -> ${key.system} ${key.name}@${key.version}`,
    description: `deps.dev project package mapping for ${config.project} and ${key.name}@${key.version}`,
    status: statusFromMapping(mapping),
    created_at: fetchedAt,
    updated_at: fetchedAt,
    labels: labelsFromMapping(config, mapping),
    assignee: undefined,
    url: webUrl(config, mapping),
    native_status: nativeStatus(mapping),
    priority: priorityFromMapping(mapping),
    custom: {
      project: config.project,
      system: key.system,
      package: key.name,
      version: key.version,
      relation_type: mapping.relationType,
      relation_provenance: mapping.relationProvenance,
      verified_attestation_count: verified.length,
      slsa_provenances: mapping.slsaProvenances,
      attestations: mapping.attestations,
      package_web_url: webUrl(config, mapping),
      project_package_versions_api_url: `${config.apiUrl}${projectPackageVersionsPath(config.project)}`,
      raw: mapping,
    },
  };
}

function matchesConfiguredFilters(config: Config, mapping: ProjectPackageVersion): boolean {
  if (!config.query) return true;
  const key = keyParts(config, mapping);
  const needle = config.query.toLowerCase();
  const haystack = [
    config.project,
    key.system,
    key.name,
    key.version,
    nativeStatus(mapping),
    mapping.relationType,
    mapping.relationProvenance,
    ...(mapping.attestations ?? []).map((attestation) => `${attestation.type ?? ""} ${attestation.sourceRepository ?? ""} ${attestation.commit ?? ""}`),
  ].join(" ").toLowerCase();
  return haystack.includes(needle);
}

function matchesFilters(config: Config, mapping: ProjectPackageVersion, params: SubjectListParams): boolean {
  if (!matchesConfiguredFilters(config, mapping)) return false;
  const subject = subjectFromMapping(config, mapping);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

class DepsDevProjectPackageVersionsClient {
  constructor(private readonly config: Config) {}

  async requestJson<T>(path: string): Promise<T> {
    const response = await fetch(`${this.config.apiUrl}${path}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`,
      },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`deps.dev API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return JSON.parse(text) as T;
  }

  async list(): Promise<ProjectPackageVersion[]> {
    const response = await this.requestJson<ProjectPackageVersionsResponse>(projectPackageVersionsPath(this.config.project));
    return (response.versions ?? []).slice(0, this.config.limit);
  }

  async get(system: string, packageName: string, requestedVersion: string): Promise<ProjectPackageVersion> {
    const mappings = await this.list();
    const found = mappings.find((mapping) => {
      const key = keyParts(this.config, mapping);
      return key.system === system.toUpperCase() && key.name === packageName && key.version === requestedVersion;
    });
    if (!found) throw new Error(`deps.dev project package mapping not found: ${system}:${packageName}:${requestedVersion}`);
    return found;
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: DepsDevProjectPackageVersionsClient; config: Config } | null = null;
  const runtime = (): { client: DepsDevProjectPackageVersionsClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new DepsDevProjectPackageVersionsClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const mappings = await client.list();
      return {
        subjects: mappings.filter((mapping) => matchesFilters(config, mapping, params)).map((mapping) => subjectFromMapping(config, mapping)),
        next_cursor: null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      const id = parseMappingId(params.id);
      return subjectFromMapping(config, await client.get(id.system, id.packageName, id.version));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: false,
        native_status_values: ["verified-attestation", "attestation-unverified", "unverified-metadata", "mapped"],
        status_dispatch_hints: [
          { native_status: "verified-attestation", status: "done" },
          { native_status: "unverified-metadata", status: "in-progress" },
          { native_status: "mapped", status: "ready" },
        ],
        custom_fields: ["project", "system", "package", "version", "relation_type", "relation_provenance", "verified_attestation_count", "slsa_provenances", "attestations", "package_web_url", "project_package_versions_api_url", "raw"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { DepsDevProjectPackageVersionsClient, keyParts, labelsFromMapping, mappingSubjectId, matchesConfiguredFilters, matchesFilters, nativeStatus, normalizeProject, parseMappingId, priorityFromMapping, projectPackageVersionsPath, statusFromMapping, subjectFromMapping, verifiedAttestations, webUrl };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "deps.dev project package versions subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "DEPSDEV_PROJECT", description: "Project identifier, for example github.com/facebook/react or facebook/react.", required: true },
    { name: "DEPSDEV_API_URL", description: `Optional deps.dev API base URL. Defaults to ${DEFAULT_API_URL}.`, required: false },
    { name: "DEPSDEV_WEB_URL", description: `Optional deps.dev web base URL. Defaults to ${DEFAULT_WEB_URL}.`, required: false },
    { name: "DEPSDEV_QUERY", description: "Optional local text query applied to list calls.", required: false },
    { name: "DEPSDEV_LIMIT", description: "Optional list page size from 1 to 1500. Defaults to 100.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
