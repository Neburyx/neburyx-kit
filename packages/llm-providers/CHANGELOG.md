# Changelog

## Unreleased

## 0.1.1 - 2026-12-03

### Added

- `ProviderFailure.reason`: `'redirect-refused'` when a service answered with a redirect that the adapter refused (the code stays `unreachable`); never the target. The chat models report `errorCode: 'redirect-refused'` to the hook's `onFailure`.

### Changed

- A base URL may hold a path prefix (for a gateway or proxy under a path) in every adapter; a query, a fragment and user information are still refused, and a redirect is still not followed.

### Fixed

- A credential whose value is the word `timeout` was taken for a deadline that had passed, and no request was sent; the deadline now settles to a value no credential can equal, so the credential is sent like any other.

## 0.1.0 - 2026-12-03

### Added

- First release: model adapters for a host: the Anthropic Messages API, a local server that speaks the chat-completions form, and tool-chat models for Anthropic and any OpenAI-compatible endpoint, with a loopback stub in `./testing`.
