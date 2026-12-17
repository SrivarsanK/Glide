## Description

<!-- Provide a brief explanation of the change and the rationale behind it. -->

## Type of Change

- [ ] 🐛 Bug fix (non-breaking change which fixes an issue)
- [ ] ✨ New feature (non-breaking change which adds functionality)
- [ ] 💥 Breaking change (fix or feature that would cause existing functionality to change)
- [ ] 📝 Documentation update
- [ ] ⚡ Performance improvement
- [ ] ♻️ Refactoring

## Related Issues

<!-- Link to the open issue this PR addresses -->
Closes #<!-- issue number -->

## Pre-Submission Checklist

- [ ] I searched open PRs and issues to confirm this is not a duplicate.
- [ ] I commented on and was assigned the linked issue before starting work (or this is a minor doc/typo fix).
- [ ] If AI tools or automated agents assisted with this PR, I personally reviewed, tested, and understand every changed line.

## Verification Checklist

- [ ] Code compiles cleanly (`npm run build`)
- [ ] Unused code check passes (`npm run knip`)
- [ ] TypeScript check passes (`npm run typecheck`)
- [ ] Unit tests pass (`npm test`)
- [ ] Bundled editor artifact check passes (`npm run test:artifact`)
- [ ] Browser checks pass when changing the editor, bridge, or CLI (`npm run test:consumer && npm run test:hosted && npm run test:freeze`)
- [ ] Added tests under `src/__tests__/` for new features / bug fixes where applicable
- [ ] Updated documentation and bundled skills if public behavior changed
