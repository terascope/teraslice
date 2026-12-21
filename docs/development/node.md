---
title: Updating Node Versions
sidebar_label: Node
---

## Adding a new node version

Updating node is a multi-step process that requires changes across multiple Terascope repositories.

### 1. Updating node in teraslice

Add the new node version to the node version arrays in `.github/workflows` in teraslice.

- publish-tag.yml - `NODE_VERSIONS`
- publish-dev.yml - `NODE_VERSIONS`
- test.yml - `NODE_VERSIONS`, `NODE_VERSIONS_OTHER` and `NODE_VERSIONS_K8S`

publish-master.yml only builds the default node version, see [Changing the default node version](#changing-the-default-node-version).

Once the node version has been added to the arrays of all the workflow .yml files, pushing the branch and making a new PR should trigger CI to run new tests with the added node version. Once all tests are passing, then a new node version has been successfully introduced to teraslice.

### 2. Updating node in assets

Update the [workflows](https://github.com/terascope/workflows) repo to include the new node version:

Update node matrices in workflows/.github/workflows/asset-build-and-publish.yml and workflows/.github/workflows/asset-test.yml

After it's merged, Copy hash from the merge of workflows and append to `uses` in .github/workflows/build-and-publish-asset.yml and .github/workflows/test-asset.yml of each of these assets:

- [file-assets](https://github.com/terascope/file-assets)
- [standard-assets](https://github.com/terascope/standard-assets)
- [kafka-assets](https://github.com/terascope/kafka-assets)
- [elasticsearch-assets](https://github.com/terascope/elasticsearch-assets)
- [chaos-assets](https://github.com/terascope/chaos-assets)

Example `test-asset.yml`:

```yaml
jobs:
  call-asset-test-workflow:
    uses: terascope/workflows/.github/workflows/asset-test.yml@ieqo2423biu22 <- Replace everything after `@` w/ new merge hash
    secrets: inherit
```

**_IMPORTANT NOTE:_** elasticsearch-assets has it's own `test-asset.yml` so it's important to manually add the node version to the matrices of that file.

Create all new releases for the assets before moving on to the next step.

## Removing a node version

### 1. In teraslice repo

- .github/workflows/test.yml - remove the version from `NODE_VERSIONS`, `NODE_VERSIONS_OTHER`, `NODE_VERSIONS_K8S` and `NODE_VERSIONS_EXT_STORAGE`
- .github/workflows/publish-dev.yml and .github/workflows/publish-tag.yml - remove the version from `NODE_VERSIONS`
- package.json - raise `engines.node` to the lowest version tested in CI, then run `pnpm sync` to copy it to every package
- packages/scripts/src/helpers/misc.ts - `engines.node` fallback defaults in `_getRootInfo`
- docs/getting-started.md - Node.js requirement

### 2. In workflows repo

Remove the version from the node matrices in workflows/.github/workflows/asset-build-and-publish.yml and workflows/.github/workflows/asset-test.yml, then update the assets as described above.

## Changing the default node version

Although multiple node versions are supported, there is always a "default" version.
To set a new default version make changes to the following:

### 1. In workflows repo

- .github/workflows/asset-build-and-publish.yml - assets-upload job `node-version` variable
- .github/workflows/asset-test.yml - test-macos job `node-version` variable
- .github/workflows/refresh-docker-cache.yml and .github/workflows/cache-docker-images.yml - `node-version` variable

### 2. In teraslice repo

- Update all .github/workflows that use the workflows repo with the new commit hash from step 1
- Dockerfile and Dockerfile.dev - `NODE_VERSION` variable
- .github/workflows/publish-master.yml - `NODE_VERSION` env variable
- .github/workflows/publish-dev.yml and .github/workflows/publish-tag.yml - `node-version` in the `Setup Node` steps
- .github/workflows/test.yml - set `NODE_VERSION_MAIN` (used by verify-build, lint-and-sync, e2e-tests, e2e-v2-api-tests and the opensearch matrix) and `NODE_VERSIONS_EXT_STORAGE` (used by the encrypted and external asset storage e2e jobs)
- packages/scripts/src/helpers/config.ts - `__DEFAULT_NODE_VERSION` variable
- packages/teraslice-cli/src/helpers/asset-src.ts - `bundleTarget` default in the constructor
- helm/teraslice/values.yaml and helm/teraslice/README.md - `image.nodeVersion` is updated automatically by the `ts-scripts bump` command based on the Dockerfile default `NODE_VERSION` and base image.
