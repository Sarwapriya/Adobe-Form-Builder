import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  Box,
  Button,
  Chip,
  Divider,
  FormControlLabel,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import CloudUploadIcon from "@mui/icons-material/CloudUpload";
import { ApiError } from "../../api/apiClient";
import {
  getDeploymentSettings,
  getResourceCheckSettings,
  saveDeploymentTarget,
  saveResourceCheckSettings,
  setActiveDeploymentEnvironment,
  type ResourceCheckSettings,
  type SftpDeploymentSettings,
  type SftpEnvironment,
  type SftpTargetConfig,
  type SftpTargetView,
} from "../../api/adminApi";
import { SectionHeader } from "../common/SectionHeader";
import { LoadingState } from "../common/LoadingState";
import { showToast } from "../../store/toastStore";

/** One environment's own connection form (Staging or Production) — kept as
 * its own component so each side has independent field state and its own
 * Save button, matching this page's other settings panels (e.g.
 * FabrixSettingsManager). Saving here only ever updates that one
 * environment's row; it does not change which environment is active. */
function SftpTargetPanel({
  environment,
  target,
  onSaved,
}: {
  environment: SftpEnvironment;
  target: SftpTargetView;
  onSaved: (settings: SftpDeploymentSettings) => void;
}) {
  const [form, setForm] = useState<SftpTargetConfig>(target);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(target);
  }, [target]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const settings = await saveDeploymentTarget(environment, {
        host: form.host,
        port: form.port,
        username: form.username,
        privateKeyPath: form.privateKeyPath,
        remotePath: form.remotePath,
        apiEndpoint: form.apiEndpoint,
        resourceTrackingBaseUrl: form.resourceTrackingBaseUrl,
        questionMasterRemotePath: form.questionMasterRemotePath,
      });
      onSaved(settings);
      showToast("Saved.", "success");
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Failed to save deployment target", "error");
    } finally {
      setSaving(false);
    }
  }

  const label = environment === "staging" ? "Staging" : "Production";

  return (
    <Paper variant="outlined" sx={{ p: 2, flex: 1, minWidth: 320 }}>
      <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
        {label}
      </Typography>

      <Box component="form" onSubmit={handleSave}>
        <Stack spacing={1.5} sx={{ mb: 1.5 }}>
          <TextField
            label="Host"
            size="small"
            value={form.host}
            onChange={(e) => setForm((f) => ({ ...f, host: e.target.value }))}
            required
            placeholder="e.g. samsung-mena-mkt-prod6-1.campaign.adobe.com"
          />
          <Stack direction="row" spacing={1.5}>
            <TextField
              label="Port"
              size="small"
              type="number"
              value={form.port}
              onChange={(e) => setForm((f) => ({ ...f, port: Number(e.target.value) || 22 }))}
              sx={{ width: 120 }}
            />
            <TextField
              label="Username"
              size="small"
              value={form.username}
              onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
              required
              sx={{ flex: 1 }}
            />
          </Stack>
          <TextField
            label="Private Key Path"
            size="small"
            value={form.privateKeyPath}
            onChange={(e) => setForm((f) => ({ ...f, privateKeyPath: e.target.value }))}
            required
            placeholder="/app/keys/adobe_sftp_key"
            error={Boolean(target.privateKeyPath) && !target.privateKeyFound}
            helperText={
              !target.privateKeyPath
                ? "Path to the key file inside the backend container (e.g. /app/keys/adobe_sftp_key) — saved in the database; the key's contents are never stored"
                : target.privateKeyFound
                  ? "Key file found on the backend — saved in the database; the key's contents are never stored"
                  : "Saved path, but no key file exists there on the backend. Mount the key into the container and save this path (see DEPLOYMENT.md)"
            }
          />
          <TextField
            label="Remote Path"
            size="small"
            value={form.remotePath}
            onChange={(e) => setForm((f) => ({ ...f, remotePath: e.target.value }))}
            required
            placeholder="/incoming/ACC/Operations/HRForms/ToProcess"
          />
          <TextField
            label="API Endpoint"
            size="small"
            value={form.apiEndpoint}
            onChange={(e) => setForm((f) => ({ ...f, apiEndpoint: e.target.value }))}
            required
            placeholder="https://res6.mena2p.crm.samsung.com/ingest"
            helperText="Baked into every form's master data JS file (param.apiEndpoint) the next time it's published while this environment is active"
          />
        </Stack>

        <Divider sx={{ my: 1.5 }}>
          <Typography variant="caption" color="text.secondary">
            Question Master
          </Typography>
        </Divider>
        <Stack spacing={1.5} sx={{ mb: 1.5 }}>
          <TextField
            label="Question Master Remote Path"
            size="small"
            value={form.questionMasterRemotePath}
            onChange={(e) => setForm((f) => ({ ...f, questionMasterRemotePath: e.target.value }))}
            required
            placeholder="/incoming/ACC/Operations/QuestionMaster/ToProcess"
            helperText="Where a generated Question Master CSV deploys to, on the same host/credentials above (see the Question Master page's Deploy action)"
          />
        </Stack>

        <Divider sx={{ my: 1.5 }}>
          <Typography variant="caption" color="text.secondary">
            Uploaded documents
          </Typography>
        </Divider>
        <Stack spacing={1.5} sx={{ mb: 1.5 }}>
          <TextField
            label="Resource Tracking Base URL"
            size="small"
            value={form.resourceTrackingBaseUrl}
            onChange={(e) => setForm((f) => ({ ...f, resourceTrackingBaseUrl: e.target.value }))}
            required
            placeholder="https://res6.mena2p.crm.samsung.com/res/tracking/"
            helperText="Where an uploaded Terms & Conditions / Privacy Policy PDF resolves once deployed, for whichever campaign has this environment active at upload time"
          />
        </Stack>

        <Button
          type="submit"
          size="small"
          variant="contained"
          disabled={
            !form.host.trim() ||
            !form.username.trim() ||
            !form.privateKeyPath.trim() ||
            !form.apiEndpoint.trim() ||
            !form.resourceTrackingBaseUrl.trim() ||
            !form.questionMasterRemotePath.trim() ||
            saving
          }
        >
          {saving ? "Saving..." : `Save ${label}`}
        </Button>
      </Box>
    </Paper>
  );
}

function validMinutes(value: string): boolean {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 1440;
}

/** After each successful SFTP deploy, the backend checks (after `delayMinutes`)
 * that every published file is served by each Adobe Campaign frontal server
 * listed here; if anything is missing it re-checks `recheckDelayMinutes` after
 * that first check completed, and emails the admins if it still fails (see
 * backend's resource_check_service.py and the form page's ResourceCheckPanel). */
function ResourceCheckSettingsPanel() {
  const [settings, setSettings] = useState<ResourceCheckSettings | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [stagingText, setStagingText] = useState("");
  const [productionText, setProductionText] = useState("");
  const [delay, setDelay] = useState("20");
  const [recheckDelay, setRecheckDelay] = useState("5");
  const [saving, setSaving] = useState(false);

  function apply(next: ResourceCheckSettings) {
    setSettings(next);
    setEnabled(next.enabled);
    setStagingText(next.staging.join("\n"));
    setProductionText(next.production.join("\n"));
    setDelay(String(next.delayMinutes));
    setRecheckDelay(String(next.recheckDelayMinutes));
  }

  useEffect(() => {
    getResourceCheckSettings()
      .then(apply)
      .catch((err) => showToast(err instanceof ApiError ? err.message : "Failed to load availability check settings", "error"));
  }, []);

  const staging = stagingText.split(/[\n,]+/).map((h) => h.trim()).filter(Boolean);
  const production = productionText.split(/[\n,]+/).map((h) => h.trim()).filter(Boolean);
  const delayValid = validMinutes(delay);
  const recheckDelayValid = validMinutes(recheckDelay);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      apply(
        await saveResourceCheckSettings({
          enabled,
          staging,
          production,
          delayMinutes: Number(delay),
          recheckDelayMinutes: Number(recheckDelay),
        }),
      );
      showToast("Saved.", "success");
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Failed to save availability check settings", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 2, mt: 2 }}>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        Availability check after deployment
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1.5 }}>
        After every successful SFTP push, FormIQ waits the first delay below, then requests each published file from
        every server listed for whichever environment (Staging/Production above) that deploy actually targeted
        (https://&lt;server&gt;.campaign.adobe.com/res/tracking/&lt;file&gt;). If anything is missing, it re-checks
        once the re-check delay after that first check finished, and emails the admins if it still fails. Results
        show on the form page.
      </Typography>
      {!settings ? (
        <LoadingState />
      ) : (
        <Box component="form" onSubmit={handleSave}>
          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <Paper variant="outlined" sx={{ p: 2, flex: 1, minWidth: 240 }}>
              <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
                Staging
              </Typography>
              <Stack spacing={1}>
                <TextField
                  label="Frontal servers (one per line)"
                  size="small"
                  multiline
                  minRows={4}
                  value={stagingText}
                  onChange={(e) => setStagingText(e.target.value)}
                  helperText="e.g. samsung-mena-mid-stage7-1, or a full host name"
                  error={staging.length === 0}
                />
                <Button size="small" onClick={() => setStagingText(settings.defaultStagingHosts.join("\n"))}>
                  Reset to the default staging servers
                </Button>
              </Stack>
            </Paper>
            <Paper variant="outlined" sx={{ p: 2, flex: 1, minWidth: 240 }}>
              <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
                Production
              </Typography>
              <Stack spacing={1}>
                <TextField
                  label="Frontal servers (one per line)"
                  size="small"
                  multiline
                  minRows={4}
                  value={productionText}
                  onChange={(e) => setProductionText(e.target.value)}
                  helperText="e.g. samsung-mena-mid-prod7-1, or a full host name"
                  error={production.length === 0}
                />
                <Button size="small" onClick={() => setProductionText(settings.defaultProductionHosts.join("\n"))}>
                  Reset to the default production servers
                </Button>
              </Stack>
            </Paper>
          </Stack>

          {/* Shared by both environments — one check schedule/toggle, not a per-environment setting. */}
          <Stack spacing={1.5} sx={{ mb: 1.5, maxWidth: 560 }}>
            <FormControlLabel
              control={<Switch checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />}
              label={enabled ? "Automatic checks on" : "Automatic checks off"}
            />
            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
              <TextField
                label="First check (minutes after deployment)"
                size="small"
                type="number"
                value={delay}
                onChange={(e) => setDelay(e.target.value)}
                error={!delayValid}
                helperText={delayValid ? " " : "Between 1 and 1440 minutes"}
                sx={{ width: 250 }}
              />
              <TextField
                label="Re-check (minutes after a failed check)"
                size="small"
                type="number"
                value={recheckDelay}
                onChange={(e) => setRecheckDelay(e.target.value)}
                error={!recheckDelayValid}
                helperText={recheckDelayValid ? " " : "Between 1 and 1440 minutes"}
                sx={{ width: 250 }}
              />
            </Stack>
          </Stack>
          <Button
            type="submit"
            size="small"
            variant="contained"
            disabled={saving || staging.length === 0 || production.length === 0 || !delayValid || !recheckDelayValid}
          >
            {saving ? "Saving..." : "Save availability check"}
          </Button>
        </Box>
      )}
    </Paper>
  );
}

/**
 * Admin-only Adobe Campaign SFTP deployment settings (Configuration >
 * Deployment) — two independent targets (Staging/Production), each with its
 * own host/port/username/private-key-path/remote-path, plus a switch
 * choosing which one Publish/Deploy actually pushes generated files to (see
 * backend's sftpService.ts/sftpSettingsService.ts). Everything here is
 * stored in the database (AdminSettings rows) rather than env vars, since an
 * admin should be able to change it without redeploying the backend.
 *
 * The private key file itself is never uploaded or stored here — only the
 * local path to it on whichever machine runs the backend, so switching
 * environments/hosts still requires the right key file to already exist at
 * that path on that machine.
 */
export function DeploymentSettingsManager() {
  const [settings, setSettings] = useState<SftpDeploymentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      setSettings(await getDeploymentSettings());
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Failed to load deployment settings", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleActiveEnvironmentChange(next: SftpEnvironment) {
    if (!settings || next === settings.activeEnvironment) return;
    if (next === "production" && !window.confirm("Switch live deployment to Production? Every Publish/Deploy from now on will push to the production server.")) {
      return;
    }
    setSwitching(true);
    try {
      setSettings(await setActiveDeploymentEnvironment(next));
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Failed to switch active environment", "error");
    } finally {
      setSwitching(false);
    }
  }

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <SectionHeader icon={<CloudUploadIcon fontSize="small" color="primary" />} title="Deployment" />
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1.5 }}>
        On every Publish/Deploy, the generated form files are pushed over SFTP to whichever target is active below.
        This is best-effort — a failed push never fails the publish itself, and the configured host is typically only
        reachable from the office network/VPN.
      </Typography>

      {loading || !settings ? (
        <LoadingState />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
            <Typography variant="body2">Active environment:</Typography>
            <RadioGroup
              row
              value={settings.activeEnvironment}
              onChange={(e) => void handleActiveEnvironmentChange(e.target.value as SftpEnvironment)}
            >
              <FormControlLabel value="staging" control={<Radio size="small" disabled={switching} />} label="Staging" />
              <FormControlLabel value="production" control={<Radio size="small" disabled={switching} />} label="Production" />
            </RadioGroup>
            <Chip
              size="small"
              label={settings.activeEnvironment === "production" ? "Deploying to Production" : "Deploying to Staging"}
              color={settings.activeEnvironment === "production" ? "warning" : "default"}
            />
          </Stack>

          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
            <SftpTargetPanel environment="staging" target={settings.staging} onSaved={setSettings} />
            <SftpTargetPanel environment="production" target={settings.production} onSaved={setSettings} />
          </Stack>

          <ResourceCheckSettingsPanel />
        </>
      )}
    </Paper>
  );
}
