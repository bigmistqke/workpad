Issues and pull/merge requests of the project's GitHub, GitLab or Forgejo repository
link themselves: write `#12` for issue 12 and `!34` for pull or merge request
34, as plain text. `owner/repo#12` and `group/project!34` point into another
repository on the same host. Inside code (`` `#12` ``) they stay text.

A repository on another forge takes that forge's name in front:
`github:owner/repo#12`, `gitlab:group/project!34`, `codeberg:owner/repo#5`.
These link from any project, also one whose own forge workpad doesn't know.

The repository is read from the project's `origin` remote, so a self-hosted
GitLab works too, and Codeberg (which runs Forgejo). Without such a remote (a folder that is no git checkout)
they stay text; the project's config can say which:

```ts
import forge from '@bigmistqke/workpad/forge'

export default defineConfig({
  plugins: [forge({ host: 'gitlab.com', repo: 'group/project' })],
})
```

`kind: 'github' | 'gitlab' | 'forgejo'` is needed only for a host whose name
doesn't say, such as a self-hosted Forgejo:

```ts
forge({ kind: 'forgejo' }) // host and repo still from the origin remote
```

On Forgejo, `#12` links to issue 12 and `!34` to pull request 34; issues and
pull requests share their numbers there, so `#34` reaches that pull request
too.

```markdown
Fixed in !34, which closes #12 (see also bigmistqke/other#3 and github:solidjs/solid#2000).
```
