# Toggly Feature Flags for Azure DevOps

Ship feature changes with the same pipeline that ships your code.

This extension connects Azure Pipelines to [Toggly](https://toggly.io) so you can create flags, track releases, activate with quality gates, and roll back from YAML — using a Toggly service connection.

**Docs:** [Azure DevOps integration](https://docs.toggly.io/integrations/azure-devops) · **Site:** [toggly.io](https://toggly.io)

---

## What you get

- **Seven typed tasks** for the common flag and release workflows
- **Toggly service connection** (OAuth2 client credentials)
- **Output variables** such as `Toggly.ReleaseId` for later steps
- **Build summary** markdown so release context shows on the run
- **`TogglyCLI@1`** escape hatch when you need a pinned CLI command

![Typed pipeline tasks](images/screenshots/typed-tasks.png)

---

## Quick start

1. Install this extension in your Azure DevOps organization.
2. Project Settings → Service connections → **New service connection** → **Toggly Feature Flags**. Set API URL to `https://app.toggly.io/api`, then enter Client ID and Client Secret from [app.toggly.io](https://app.toggly.io) (Team Settings → API Credentials).
3. Add a task to your pipeline and enter application ID and environment as text (for example `Production`).

```yaml
- task: TogglyActivateRelease@1
  inputs:
    connectedService: 'Toggly-Production'
    releaseId: '$(Toggly.ReleaseId)'
    environment: 'Production'
```

Activate and rollback **require** `environment` (sent as the API query parameter).

---

## Typed pipeline tasks

| Task | What it does |
| --- | --- |
| `TogglyCreateRelease@1` | Create a release |
| `TogglyAssociateBuild@1` | Link the current build to a release |
| `TogglyCreateFeature@1` | Create a feature flag |
| `TogglyUpdateFeature@1` | Update feature metadata |
| `TogglyUpdateFeatureEnv@1` | Enable, disable, or set filters per environment |
| `TogglyActivateRelease@1` | Activate a release (optional gate wait) |
| `TogglyRollbackRelease@1` | Roll back a release |

The default management endpoint is `https://app.toggly.io/api/v2`. Typed tasks
preserve explicit API versions. Configure the final URL because redirects fail.

### Approval and retries

A pending change (HTTP 202 or 200) fails the task and displays the change ID.
Keep dependent steps conditional on success. Verify the reviewed change is live
before continuing. In legacy workspaces verify live state even after HTTP 200.

Give each environment update a unique YAML step name. For classic releases,
loops, incomplete runner identities and retries across builds, set
`idempotencyKey` to a separate hyphenated UUID per logical write. Preserve it on
identical retries. Otherwise the task derives a stable key from the run, named
step and target. Reconcile HTTP 409 before starting new work with a new key.
Only pending changes are deduplicated.

---

## TogglyCLI@1 (escape hatch)

Use when you need a pinned [`toggly-cli`](https://docs.toggly.io/sdks/cli) binary for commands outside the typed tasks.

![CLI escape hatch](images/screenshots/cli-escape-hatch.png)

| Input | Required | Notes |
| --- | --- | --- |
| `version` | yes | Exact `MAJOR.MINOR.PATCH` (for example `0.2.1`). Never `latest`. |
| `args` | yes | Quote-aware CLI arguments. **Do not put secrets here.** |
| `clientId` / `clientSecret` | yes | Mapped to `TOGGLY_CLIENT_*` for the CLI |
| `baseUrl` / `authority` | no | Optional overrides |

Agents need Python 3 (`python3` or `python`) on `PATH`.

For approval-aware environment writes, pin CLI 0.6.0 once published and verified.
Pass `--idempotency-key` with the same UUID on retries. Pending commands print
the change ID and exit 3, which fails the task. Updating the extension alone
leaves older CLI pins in place. The 0.2.1 example below only associates a build.

```yaml
- task: TogglyCLI@1
  inputs:
    version: "0.2.1"
    clientId: $(TOGGLY_CLIENT_ID)
    clientSecret: $(TOGGLY_CLIENT_SECRET)
    args: >-
      associate-build
      --project-key my-app
      --environment Production
      --ci-provider azure-devops
      --run-id $(Build.BuildId)
      --pipeline-name "$(Build.DefinitionName)"
      --branch $(Build.SourceBranchName)
      --commit-sha $(Build.SourceVersion)
      --build-number $(Build.BuildNumber)
```

---

## Secrets

Use secret pipeline variables and the service connection (or CLI task inputs). Never put client secrets in `args` or commit them to YAML.

---

## Learn more

- Full guide: [docs.toggly.io/integrations/azure-devops](https://docs.toggly.io/integrations/azure-devops)
- Source: [ops-ai/toggly-azure-devops](https://github.com/ops-ai/toggly-azure-devops)
- Support: [toggly.io/support](https://toggly.io/support)
