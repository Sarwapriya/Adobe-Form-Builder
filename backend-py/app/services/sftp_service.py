"""Port of `backend/src/services/sftpService.ts`.

Pushes a just-published form's generated output files to the currently
active SFTP deployment target (Configuration > Deployment — see
`sftp_settings_service.py` for the staging/production config this reads).
Never raises — always returns a result, matching
`form_builder_service.publish_form`'s "a deployment failure never fails the
publish itself" contract. Never logs the private key's path or contents —
only host/username/remote path/file count.

The configured host is normally only reachable from the office network/VPN
— a failure here (timeout, connection refused, unknown host) is expected
and non-fatal.
"""

from __future__ import annotations

import os
import socket
from dataclasses import dataclass

import paramiko
from sqlalchemy.orm import Session

from app.services.sftp_settings_service import SftpEnvironment, SftpTargetConfig, get_sftp_deployment_settings

# Matches `ssh2-sftp-client`'s `readyTimeout: 15000` in the Node original —
# this host is normally only reachable from the office network/VPN, so a
# connection attempt from anywhere else must fail fast rather than hang the
# background thread indefinitely (paramiko.Transport applies NO timeout of
# its own to the initial TCP connect unless handed an already-bound,
# already-timed-out socket, which is what this does).
_CONNECT_TIMEOUT_SECONDS = 15


@dataclass
class SftpDeployFile:
    """Absolute local path of an already-generated file on disk, plus the
    file name to use on the remote server."""

    absolutePath: str
    remoteFileName: str


@dataclass
class SftpDeployResult:
    ok: bool
    filesDeployed: int = 0
    error: str | None = None
    # Which environment this deploy actually targeted — `None` only when `ok`
    # is False because no environment was configured at all. Downstream,
    # resource_check_service uses this to check the SAME environment's
    # frontal servers (a staging deploy must never be checked against
    # production's servers, and vice versa).
    environment: SftpEnvironment | None = None


@dataclass
class SftpDownloadResult:
    ok: bool
    content: bytes | None = None
    fileName: str | None = None
    error: str | None = None
    environment: SftpEnvironment | None = None


def _connect(target: SftpTargetConfig) -> tuple[socket.socket, paramiko.Transport, paramiko.SFTPClient]:
    """Shared connect/auth sequence for both the deploy push and the
    read-only download below — same timeout/auth handling either way, so a
    change to one (e.g. a stricter timeout) can't silently drift from the
    other."""
    sock = socket.create_connection((target.host, target.port), timeout=_CONNECT_TIMEOUT_SECONDS)
    sock.settimeout(None)  # blocking mode for the rest of the (already-established) session
    transport = paramiko.Transport(sock)
    transport.banner_timeout = _CONNECT_TIMEOUT_SECONDS
    transport.auth_timeout = _CONNECT_TIMEOUT_SECONDS
    transport.connect(username=target.username, pkey=_load_private_key(target.privateKeyPath))
    sftp = paramiko.SFTPClient.from_transport(transport)
    assert sftp is not None
    return sock, transport, sftp


def download_file(db: Session, remote_path: str) -> SftpDownloadResult:
    """Best-effort, read-only download of a single file from the active SFTP
    deployment target (Configuration > Deployment > SFTP Browser) — lets an
    admin fetch exactly what's on Adobe's server right now, straight from the
    app, to verify a deploy actually landed without needing a separate SSH/
    SFTP client pointed at Adobe's infrastructure. Never writes or deletes
    anything remote. Never raises — same {ok, error} contract as
    `deploy_generated_files`."""
    settings = get_sftp_deployment_settings(db)
    environment = settings.activeEnvironment
    target = settings.production if environment == "production" else settings.staging
    if not target.host or not target.username or not target.privateKeyPath:
        return SftpDownloadResult(
            ok=False, environment=environment, error="SFTP deployment is not configured for the active environment (Configuration > Deployment)"
        )
    if not os.path.isfile(target.privateKeyPath):
        return SftpDownloadResult(
            ok=False,
            environment=environment,
            error="SFTP private key file not found at the configured path (when the backend runs in Docker this is a path inside the container - mount the key file into it)",
        )

    sock: socket.socket | None = None
    transport: paramiko.Transport | None = None
    try:
        sock, transport, sftp = _connect(target)
        with sftp.open(remote_path, "rb") as fh:
            content = fh.read()
        sftp.close()
        file_name = os.path.basename(remote_path.rstrip("/")) or "download"
        print(f"[sftp_service] download succeeded {{'host': target.host, 'remotePath': remote_path}}")
        return SftpDownloadResult(ok=True, environment=environment, content=content, fileName=file_name)
    except Exception as err:  # noqa: BLE001 — normalized into the same {ok, error} shape as every other best-effort sender
        message = str(err) or "Unknown SFTP error"
        print(f"[sftp_service] download failed {{'host': target.host, 'remotePath': remote_path, 'error': message}}")
        return SftpDownloadResult(ok=False, environment=environment, error=message)
    finally:
        if transport is not None:
            transport.close()
        elif sock is not None:
            sock.close()


def _mkdir_p(sftp: paramiko.SFTPClient, remote_directory: str) -> None:
    """Best-effort recursive remote mkdir — mirrors `ssh2-sftp-client`'s
    `mkdir(path, true)`, silently tolerating a directory that already
    exists."""
    remote_directory = remote_directory.rstrip("/")
    if not remote_directory:
        return
    parts = [p for p in remote_directory.split("/") if p]
    current = "" if remote_directory.startswith("/") else None
    path = "/" if remote_directory.startswith("/") else ""
    for part in parts:
        path = f"{path.rstrip('/')}/{part}" if path else f"/{part}"
        try:
            sftp.stat(path)
        except FileNotFoundError:
            try:
                sftp.mkdir(path)
            except OSError:
                pass


def deploy_generated_files(db: Session, files: list[SftpDeployFile], *, remote_path: str | None = None) -> SftpDeployResult:
    """Best-effort push of a just-published form's generated output files to
    the active SFTP deployment target. `remote_path` defaults to the
    target's own `remotePath` (forms); pass an override to push somewhere
    else on the same host/credentials — see `deploy_question_master_file`.
    Never raises."""
    settings = get_sftp_deployment_settings(db)
    environment = settings.activeEnvironment
    target = settings.production if environment == "production" else settings.staging
    if not target.host or not target.username or not target.privateKeyPath:
        return SftpDeployResult(ok=False, environment=environment, error="SFTP deployment is not configured for the active environment (Configuration > Deployment)")
    if not os.path.isfile(target.privateKeyPath):
        return SftpDeployResult(ok=False, environment=environment, error="SFTP private key file not found at the configured path (when the backend runs in Docker this is a path inside the container - mount the key file into it)")
    if not files:
        return SftpDeployResult(ok=True, environment=environment, filesDeployed=0)

    effective_remote_path = remote_path or target.remotePath
    log_context = {"host": target.host, "username": target.username, "remotePath": effective_remote_path, "fileCount": len(files)}
    sock: socket.socket | None = None
    transport: paramiko.Transport | None = None
    try:
        sock, transport, sftp = _connect(target)

        _mkdir_p(sftp, effective_remote_path)

        remote_base = effective_remote_path.rstrip("/")
        for file in files:
            remote_file_path = f"{remote_base}/{file.remoteFileName}"
            sftp.put(file.absolutePath, remote_file_path)

        sftp.close()
        print(f"[sftp_service] deploy succeeded {log_context}")
        return SftpDeployResult(ok=True, environment=environment, filesDeployed=len(files))
    except Exception as err:  # noqa: BLE001 — normalized into the same {ok, error} shape as every other best-effort sender
        message = str(err) or "Unknown SFTP error"
        print(f"[sftp_service] deploy failed {({**log_context, 'error': message})}")
        return SftpDeployResult(ok=False, environment=environment, error=message)
    finally:
        if transport is not None:
            transport.close()
        elif sock is not None:
            sock.close()


def deploy_question_master_file(db: Session, local_path: str, remote_file_name: str) -> SftpDeployResult:
    """Pushes one already-generated Question Master CSV to the active SFTP
    deployment target's Question-Master remote path — a separate,
    admin-configurable ingest folder from the one form files deploy to (same
    host/credentials either way; see sftp_settings_service.py). Never raises
    — same best-effort contract as `deploy_generated_files`."""
    settings = get_sftp_deployment_settings(db)
    target = settings.production if settings.activeEnvironment == "production" else settings.staging
    return deploy_generated_files(
        db,
        [SftpDeployFile(absolutePath=local_path, remoteFileName=remote_file_name)],
        remote_path=target.questionMasterRemotePath,
    )


def _load_private_key(path: str) -> paramiko.PKey:
    """Tries each key type paramiko supports in turn, matching
    `ssh2-sftp-client`'s auto-detection (the Node side never requires the
    admin to specify a key format). DSA/DSS deliberately excluded — it's been
    obsolete for years (OpenSSH disabled it by default well before this was
    written) and newer paramiko releases (5.x) dropped `DSSKey` from the
    module entirely, which made referencing it here unconditionally crash
    with `AttributeError` before ever attempting RSA/Ed25519/ECDSA — i.e. no
    key of any type could ever load, not just DSA ones."""
    last_error: Exception | None = None
    for loader in (paramiko.Ed25519Key, paramiko.RSAKey, paramiko.ECDSAKey):
        try:
            return loader.from_private_key_file(path)
        except Exception as err:  # noqa: BLE001
            last_error = err
    raise last_error or ValueError("Unsupported private key format")
