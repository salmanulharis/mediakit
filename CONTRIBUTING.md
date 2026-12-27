# Contributing to MediaKit

Thanks for your interest. Bug reports, suggestions and code are all welcome.

## Issues and suggestions

[Open an issue](https://github.com/salmanulharis/mediakit/issues) to report a problem or suggest something. For a problem, please include:

- What you did, what you expected, and what happened
- The report from **Settings > Copy diagnostic report**, which has versions and settings but no file names or folders

Please don't attach private media, or anything you don't have the right to share.

## Code

Changes come in through pull requests:

1. For anything larger than a small fix, open an issue first, so you don't spend time on something that won't fit.
2. Fork the repository and make your change on a branch. The [README](README.md#build-from-source) explains how to build and test.
3. Keep each pull request to one subject. Say what changes for the user, and which tests you ran.
4. Open the pull request against `main`.

A few things to keep to:

- MediaKit works offline and never changes the original files. Please keep it that way.
- Use generated media in tests, never personal or copyrighted files.
- If you add or update a dependency, run `corepack pnpm app:notices` and name its licence in the pull request.
- Don't add FFmpeg or other binaries to the repository.

## Who decides

MediaKit is owned and maintained by Salmanul Haris ([@salmanulharis](https://github.com/salmanulharis)), who has the final say on what is merged, where the product goes, and what is released. A good change may still be declined if it doesn't fit.

Official releases are published only by the owner, on the [releases page](https://github.com/salmanulharis/mediakit/releases).

You're free to take the code in another direction in your own fork.

## Licence of contributions

MediaKit's source code is under the [MIT licence](LICENSE). By opening a pull request, you agree that your contribution is under the same licence, and you confirm that you have the right to submit it. You keep the copyright to your work.

The name and logo are covered separately in [BRANDING.md](BRANDING.md).
