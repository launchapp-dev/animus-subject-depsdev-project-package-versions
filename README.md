# animus-subject-depsdev-project-package-versions

deps.dev project package versions subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-depsdev-project-package-versions --signature-policy strict
```

## Configuration

Required environment:

- `DEPSDEV_PROJECT`

Optional environment:

- `DEPSDEV_API_URL` defaults to `https://api.deps.dev/v3`.
- `DEPSDEV_WEB_URL` defaults to `https://deps.dev`.
- `DEPSDEV_QUERY` applies a local text query to list calls.
- `DEPSDEV_LIMIT` caps list calls between 1 and 1500 mappings.

## Subject Kind

This plugin serves `depsdev.project.package-version` subjects. Subject ids are
shaped as:

```text
depsdev.project.package-version:github.com/facebook/react:NPM:react:19.1.0
```

The plugin lists known deps.dev mappings between a configured source project and
published package versions. Project id, package version key, relation type,
relation provenance, SLSA provenance, attestations, verified attestation count,
API URL, web URL, and raw mapping metadata are preserved in `custom`.
