import { useCallback, useEffect, useState } from "react";
import {
  Box,
  Button,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Link,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from "@mui/material";
import FactCheckIcon from "@mui/icons-material/FactCheck";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import RefreshIcon from "@mui/icons-material/Refresh";
import CloudUploadIcon from "@mui/icons-material/CloudUpload";
import LinkIcon from "@mui/icons-material/Link";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import { ApiError } from "../../api/apiClient";
import { getDeployedLinks, getResourceChecks, startResourceCheck, type DeployedLinksResponse, type ResourceCheck } from "../../api/formBuilderApi";
import { useFormBuilderStore } from "../../store/formBuilderStore";
import { SectionHeader } from "../common/SectionHeader";
import { showToast } from "../../store/toastStore";
import { useResponsiveDialogProps } from "../../hooks/useResponsiveDialog";

const ACTIVE_POLL_MS = 15_000;
const IDLE_POLL_MS = 60_000;

function isActive(check: ResourceCheck | undefined): boolean {
  return check?.status === "scheduled" || check?.status === "running";
}

function formatTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function minutesUntil(iso: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000));
}

/** "samsung-mena-mid-prod7-1" → "prod7-1" for compact column headers. */
function shortHost(host: string): string {
  return host.replace(/^samsung-mena-mid-/, "").replace(/\.campaign\.adobe\.com$/, "");
}

function describe(check: ResourceCheck): { label: string; color: "default" | "info" | "success" | "error" | "warning"; detail: string } {
  const kind = check.trigger === "recheck" ? "Re-check" : check.trigger === "manual" ? "Manual check" : "Automatic check";
  const env = check.environment === "production" ? "Production" : "Staging";
  switch (check.status) {
    case "scheduled": {
      const minutes = minutesUntil(check.scheduledFor);
      return {
        label: "Scheduled",
        color: "info",
        detail: `${kind} (${env}) at ${formatTime(check.scheduledFor)}${minutes > 0 ? ` (in ${minutes} min)` : " (starting shortly)"}`,
      };
    }
    case "running":
      return { label: "Checking…", color: "info", detail: `${kind} (${env}): checking ${check.totalUrls} URLs` };
    case "passed":
      return { label: `All ${check.totalUrls} URLs OK`, color: "success", detail: `${kind} (${env}) at ${formatTime(check.completedAt)}` };
    case "failed":
      return {
        label: `${check.failedUrls} of ${check.totalUrls} failed`,
        color: "error",
        detail: `${kind} (${env}) at ${formatTime(check.completedAt)}${check.notifiedAt ? " · admins emailed" : ""}`,
      };
    default:
      return { label: "Check error", color: "warning", detail: check.errorMessage ?? "The check could not run." };
  }
}

function ResultsTable({ check }: { check: ResourceCheck }) {
  const byKey = new Map(check.results.map((r) => [`${r.fileName}\u0000${r.host}`, r]));
  return (
    <TableContainer sx={{ mt: 1.5, maxHeight: 360 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell>File</TableCell>
            {check.hosts.map((host) => (
              <TableCell key={host} align="center">
                <Tooltip title={host}>
                  <span>{shortHost(host)}</span>
                </Tooltip>
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {check.fileNames.map((fileName) => (
            <TableRow key={fileName} hover>
              <TableCell sx={{ fontFamily: "monospace", fontSize: 12, wordBreak: "break-all" }}>{fileName}</TableCell>
              {check.hosts.map((host) => {
                const r = byKey.get(`${fileName}\u0000${host}`);
                if (!r) return <TableCell key={host} align="center">–</TableCell>;
                const label = r.statusCode !== null ? String(r.statusCode) : "no response";
                return (
                  <TableCell key={host} align="center">
                    <Tooltip title={r.error ? `${r.url}\n${r.error}` : `${r.url} · ${r.elapsedMs ?? "?"} ms`}>
                      <Link
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        underline="none"
                        sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, color: r.ok ? "success.main" : "error.main" }}
                        aria-label={`${fileName} on ${host}: ${r.ok ? "OK" : "failed"} (${label})`}
                      >
                        {r.ok ? <CheckCircleIcon fontSize="small" /> : <CancelIcon fontSize="small" />}
                        <Typography variant="caption">{label}</Typography>
                      </Link>
                    </Tooltip>
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/**
 * "Campaign Links" popup — every FF/OC page actually pushed to Adobe on this
 * form's last successful Deploy, one row per locale (its FF and OC pages
 * side by side), as a live clickable tracking URL built from whichever SFTP
 * environment that deploy actually targeted (Form.lastDeployEnvironment) —
 * see backend form_builder_service.get_deployed_links. Fetches fresh on
 * every open rather than caching, so it always reflects the latest deploy.
 */
function CampaignLinksDialog({ formId, open, onClose }: { formId: string; open: boolean; onClose: () => void }) {
  const responsiveDialogProps = useResponsiveDialogProps();
  const [data, setData] = useState<DeployedLinksResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [notDeployed, setNotDeployed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setNotDeployed(false);
    setData(null);
    getDeployedLinks(formId)
      .then(setData)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 409) {
          setNotDeployed(true);
        } else {
          showToast(err instanceof ApiError ? err.message : "Failed to load campaign links", "error");
        }
      })
      .finally(() => setLoading(false));
  }, [open, formId]);

  return (
    <Dialog {...responsiveDialogProps} open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Campaign Links</DialogTitle>
      <DialogContent>
        {loading && <LinearProgress sx={{ borderRadius: 1, mb: 2 }} />}
        {!loading && notDeployed && (
          <Typography variant="body2" color="text.secondary">
            This campaign hasn't been deployed yet — click "Deploy" above first.
          </Typography>
        )}
        {!loading && data && (
          <Stack spacing={1.5}>
            <Chip
              size="small"
              label={data.environment === "production" ? "Production" : "Staging"}
              color={data.environment === "production" ? "warning" : "default"}
              sx={{ alignSelf: "flex-start" }}
            />
            {data.links.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No deployed pages found for this campaign.
              </Typography>
            ) : (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Locale / file</TableCell>
                      <TableCell align="center">Full Form</TableCell>
                      <TableCell align="center">One-Click</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.links.map((link) => (
                      <TableRow key={link.label} hover>
                        <TableCell sx={{ fontFamily: "monospace", fontSize: 12, wordBreak: "break-all" }}>{link.label}</TableCell>
                        <TableCell align="center">
                          {link.ffUrl ? (
                            <Link
                              href={link.ffUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
                            >
                              FF <OpenInNewIcon sx={{ fontSize: 14 }} />
                            </Link>
                          ) : (
                            <Typography variant="caption" color="text.secondary">
                              —
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="center">
                          {link.ocUrl ? (
                            <Link
                              href={link.ocUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
                            >
                              OC <OpenInNewIcon sx={{ fontSize: 14 }} />
                            </Link>
                          ) : (
                            <Typography variant="caption" color="text.secondary">
                              —
                            </Typography>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * "Adobe server availability" for a published form — the one place this app
 * pushes anything to Adobe over SFTP, via its own "Deploy" button (top of
 * this panel, enabled once the form is published). After each successful
 * deploy the backend checks (after a configurable delay, default 20 min)
 * that every generated file is served by every Adobe Campaign frontal server
 * (resource_check_service.py). Shows the latest check, its per-file ×
 * per-server results, and a "Check now" button. Polls while a check is
 * scheduled/running, and slowly otherwise so a newly scheduled check shows up
 * after a Deploy without a reload. Deliberately the first content block on
 * FormBuilderEditorPage — Deploy is the thing an admin should see and reach
 * for immediately, not buried in the bottom action bar alongside Publish
 * (which only makes a draft visible to subsidiary users — see
 * BuilderActionBar's own doc comment for the full Publish vs. Deploy split).
 */
export function ResourceCheckPanel({ formId }: { formId: string }) {
  const status = useFormBuilderStore((s) => s.status);
  const publishing = useFormBuilderStore((s) => s.publishing);
  const deploying = useFormBuilderStore((s) => s.deploying);
  const deploy = useFormBuilderStore((s) => s.deploy);
  const [checks, setChecks] = useState<ResourceCheck[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [starting, setStarting] = useState(false);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [linksOpen, setLinksOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const response = await getResourceChecks(formId);
      setChecks(response.checks);
      setEnabled(response.enabled);
    } catch {
      // Background refresh — keep showing the last known state.
    } finally {
      setLoaded(true);
    }
  }, [formId]);

  useEffect(() => {
    if (!publishing) void refresh();
  }, [refresh, publishing, status]);

  const latest = checks[0];
  // The newest check with results (a scheduled re-check has none yet).
  const latestCompleted = checks.find((c) => c.status === "passed" || c.status === "failed");
  const pending = checks.find((c) => isActive(c));

  useEffect(() => {
    const timer = window.setInterval(() => void refresh(), pending ? ACTIVE_POLL_MS : IDLE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh, pending]);

  if (!loaded || (status !== "published" && checks.length === 0)) return null;

  async function handleCheckNow() {
    setStarting(true);
    try {
      await startResourceCheck(formId);
      showToast("Checking the Adobe servers now…", "info");
      await refresh();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Could not start the check", "error");
    } finally {
      setStarting(false);
    }
  }

  async function handleDeployNow() {
    const result = await deploy();
    if (!result.ok) return;
    if (result.deployment && !result.deployment.ok) {
      showToast(`Deploy failed: ${result.deployment.error}`, "error");
      return;
    }
    showToast("Deployed to Adobe.", "success");
    await refresh();
  }

  const showTable = expanded ?? latestCompleted?.status === "failed";
  const latestInfo = latest ? describe(latest) : null;
  const completedInfo = latestCompleted && latestCompleted !== latest ? describe(latestCompleted) : null;

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <SectionHeader
        icon={<FactCheckIcon fontSize="small" color="primary" />}
        title="Adobe server availability"
        action={
          <Stack direction="row" spacing={1}>
            <Button
              size="small"
              variant="contained"
              startIcon={<CloudUploadIcon />}
              disabled={deploying || status !== "published"}
              onClick={() => void handleDeployNow()}
            >
              {deploying ? "Deploying…" : "Deploy"}
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<RefreshIcon />}
              disabled={starting || status !== "published" || pending?.trigger === "manual"}
              onClick={() => void handleCheckNow()}
            >
              {starting ? "Starting…" : "Check now"}
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<LinkIcon />}
              disabled={status !== "published"}
              onClick={() => setLinksOpen(true)}
            >
              Campaign Links
            </Button>
          </Stack>
        }
      />
      <CampaignLinksDialog formId={formId} open={linksOpen} onClose={() => setLinksOpen(false)} />

      {!latest ? (
        <Typography variant="body2" color="text.secondary">
          {enabled
            ? 'No checks yet. Click "Deploy" above to push this campaign to Adobe — the files are then checked automatically on every frontal server.'
            : 'Automatic checks are turned off (Configuration > Deployment). Click "Deploy" above to push to Adobe, and you can still use Check now.'}
        </Typography>
      ) : (
        <Stack spacing={0.75}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Chip size="small" label={latestInfo!.label} color={latestInfo!.color} />
            <Typography variant="body2" color="text.secondary">
              {latestInfo!.detail}
            </Typography>
          </Stack>
          {completedInfo && (
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="caption" color="text.secondary">
                Previous result:
              </Typography>
              <Chip size="small" variant="outlined" label={completedInfo.label} color={completedInfo.color} />
              <Typography variant="caption" color="text.secondary">
                {completedInfo.detail}
              </Typography>
            </Stack>
          )}
          {latest.status === "running" && <LinearProgress sx={{ borderRadius: 1 }} />}
          {latestCompleted && (
            <Box>
              <Button size="small" onClick={() => setExpanded(!showTable)} sx={{ px: 0.5 }}>
                {showTable ? "Hide details" : "Show details"}
              </Button>
              <Collapse in={showTable} unmountOnExit>
                <ResultsTable check={latestCompleted} />
              </Collapse>
            </Box>
          )}
        </Stack>
      )}
    </Paper>
  );
}
