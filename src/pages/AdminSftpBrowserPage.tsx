import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Alert, Box, Button, Chip, Paper, Stack, TextField, Typography } from "@mui/material";
import CloudDownloadIcon from "@mui/icons-material/CloudDownload";
import DownloadIcon from "@mui/icons-material/Download";
import { ApiError } from "../api/apiClient";
import { downloadSftpFile, getDeploymentSettings } from "../api/adminApi";
import { PageHeader } from "../components/common/PageHeader";
import { downloadBlob } from "../utils/download";
import { showToast } from "../store/toastStore";

/**
 * Read-only "SFTP Browser" — lets an admin fetch one file straight off the
 * currently active SFTP deployment target (Configuration > Deployment picks
 * staging vs. production) by its full remote path, to confirm exactly what's
 * on Adobe's server right now without a separate SSH/SFTP client. Never
 * writes or lists anything — a single folder path + file name, joined into
 * one remote path, sent to GET /admin/deployment-settings/sftp-download (see
 * sftp_service.download_file on the backend).
 */
export function AdminSftpBrowserPage() {
  const [activeEnvironment, setActiveEnvironment] = useState<"staging" | "production" | null>(null);
  const [folderPath, setFolderPath] = useState("");
  const [fileName, setFileName] = useState("");
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    getDeploymentSettings()
      .then((settings) => {
        setActiveEnvironment(settings.activeEnvironment);
        const target = settings.activeEnvironment === "production" ? settings.production : settings.staging;
        setFolderPath(target.remotePath);
      })
      .catch(() => {
        // Settings fetch failing (e.g. not configured yet) shouldn't block
        // the page from rendering — the folder path field just starts empty.
      });
  }, []);

  async function handleDownload(e: FormEvent) {
    e.preventDefault();
    const folder = folderPath.trim().replace(/\/+$/, "");
    const file = fileName.trim();
    if (!folder || !file) {
      showToast("Folder path and file name are both required.", "error");
      return;
    }
    const remotePath = `${folder}/${file}`;
    setDownloading(true);
    try {
      const blob = await downloadSftpFile(remotePath);
      downloadBlob(blob, file);
      showToast("Downloaded.", "success");
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Failed to download the file from SFTP", "error");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Box>
      <PageHeader
        icon={<CloudDownloadIcon />}
        title="SFTP Browser"
        subtitle="Download one file straight off the active Adobe SFTP deployment target, to confirm what's actually deployed."
      />

      <Paper variant="outlined" sx={{ p: 3, maxWidth: 640 }}>
        <Stack spacing={2}>
          {activeEnvironment && (
            <Box>
              <Typography variant="body2" color="text.secondary" component="span" sx={{ mr: 1 }}>
                Active environment:
              </Typography>
              <Chip size="small" label={activeEnvironment === "production" ? "Production" : "Staging"} color={activeEnvironment === "production" ? "success" : "warning"} />
            </Box>
          )}

          <Alert severity="info" sx={{ borderRadius: 2 }}>
            Read-only — this never writes or deletes anything on the SFTP server, it only fetches the one file you
            specify below. Change which environment this targets in Configuration &gt; Deployment.
          </Alert>

          <Box component="form" onSubmit={handleDownload}>
            <Stack spacing={2}>
              <TextField
                label="Folder path"
                size="small"
                fullWidth
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                placeholder="/incoming/ACC/Operations/HRForms/ToProcess"
                helperText="The remote directory the file lives in on the Adobe SFTP server."
              />
              <TextField
                label="File name"
                size="small"
                fullWidth
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="SELV-AR-JO_CE1H27_FF.html"
              />
              <Box>
                <Button type="submit" variant="contained" startIcon={<DownloadIcon />} disabled={downloading}>
                  {downloading ? "Downloading..." : "Download"}
                </Button>
              </Box>
            </Stack>
          </Box>
        </Stack>
      </Paper>
    </Box>
  );
}
