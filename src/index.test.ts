import { describe, expect, it } from "vitest";
import {
  keyParts,
  labelsFromMapping,
  mappingSubjectId,
  matchesConfiguredFilters,
  matchesFilters,
  nativeStatus,
  normalizeProject,
  parseMappingId,
  priorityFromMapping,
  projectPackageVersionsPath,
  statusFromMapping,
  subjectFromMapping,
  verifiedAttestations,
  webUrl,
} from "./index";

const config = {
  apiUrl: "https://api.deps.dev/v3",
  webUrl: "https://deps.dev",
  project: "github.com/facebook/react",
  limit: 100,
};

const mapping = {
  versionKey: { system: "NPM", name: "react", version: "19.1.0" },
  relationType: "SOURCE_REPO",
  relationProvenance: "SLSA_ATTESTATION",
  slsaProvenances: [{ sourceRepository: "https://github.com/facebook/react", commit: "abc123", url: "https://registry.npmjs.org/-/npm/v1/attestations/react@19.1.0", verified: true }],
  attestations: [{ type: "https://slsa.dev/provenance/v1", sourceRepository: "https://github.com/facebook/react", commit: "abc123", verified: true }],
};

describe("deps.dev project package version helpers", () => {
  it("normalizes projects and paths", () => {
    expect(normalizeProject("facebook/react")).toBe("github.com/facebook/react");
    expect(normalizeProject("https://github.com/facebook/react.git")).toBe("github.com/facebook/react");
    expect(projectPackageVersionsPath("github.com/facebook/react")).toBe("/projects/github.com%2Ffacebook%2Freact:packageversions");
    expect(mappingSubjectId("github.com/facebook/react", mapping)).toBe("depsdev.project.package-version:github.com/facebook/react:NPM:react:19.1.0");
    expect(parseMappingId("depsdev.project.package-version:github.com/facebook/react:NPM:react:19.1.0")).toEqual({ project: "github.com/facebook/react", system: "NPM", packageName: "react", version: "19.1.0" });
  });

  it("maps project package versions to subjects", () => {
    const subject = subjectFromMapping(config, mapping);
    expect(subject.id).toBe("depsdev.project.package-version:github.com/facebook/react:NPM:react:19.1.0");
    expect(subject.kind).toBe("depsdev.project.package-version");
    expect(subject.status).toBe("done");
    expect(subject.native_status).toBe("verified-attestation");
    expect(subject.custom?.verified_attestation_count).toBe(1);
  });

  it("maps provenance status", () => {
    expect(verifiedAttestations(mapping)).toHaveLength(1);
    expect(nativeStatus(mapping)).toBe("verified-attestation");
    expect(statusFromMapping(mapping)).toBe("done");
    expect(priorityFromMapping(mapping)).toBe(1);
    const unverified = { ...mapping, attestations: [], slsaProvenances: [], relationProvenance: "UNVERIFIED_METADATA" };
    expect(nativeStatus(unverified)).toBe("unverified-metadata");
    expect(statusFromMapping(unverified)).toBe("in-progress");
  });

  it("extracts labels and URLs", () => {
    expect(keyParts(config, mapping)).toEqual({ system: "NPM", name: "react", version: "19.1.0" });
    expect(labelsFromMapping(config, mapping)).toEqual(["github.com/facebook/react", "NPM", "react", "19.1.0", "verified-attestation", "relation:SOURCE_REPO", "provenance:SLSA_ATTESTATION"]);
    expect(webUrl(config, mapping)).toBe("https://deps.dev/npm/react/v/19.1.0");
  });

  it("filters by query and list params", () => {
    expect(matchesConfiguredFilters(config, mapping)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "slsa" }, mapping)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "django" }, mapping)).toBe(false);
    expect(matchesFilters(config, mapping, { status: ["done"] })).toBe(true);
    expect(matchesFilters(config, mapping, { labels_all: ["NPM", "verified-attestation"] })).toBe(true);
  });
});
