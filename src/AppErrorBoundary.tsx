import { Component, type ReactNode } from "react";
import { recoverySettings } from "./startupSafety";

export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean; storageFailed: boolean }> {
  state = { failed: false, storageFailed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  restartWithDefaultSettings = () => {
    try {
      // Preserve the connection, keychain password, library cache and listening history.
      localStorage.setItem("prism-player.settings", JSON.stringify(recoverySettings(localStorage.getItem("prism-player.settings"))));
      window.location.reload();
    } catch {
      this.setState({ storageFailed: true });
    }
  };

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="startup-recovery" role="alert">
        <h1>Prism could not finish opening</h1>
        <p>Try reopening Prism. If this happens again, restart with a safe volume, no crossfade and reduced visual effects.</p>
        <p>Your saved server connection, library cache and listening history will be kept.</p>
        <button onClick={() => window.location.reload()}>Reopen Prism</button>
        <button onClick={this.restartWithDefaultSettings}>Restart with reduced effects</button>
        {this.state.storageFailed ? <p>Prism could not save the recovery settings. Check that your user account has access to its app data and that the disk has free space.</p> : null}
      </main>
    );
  }
}
