"use client";

import { useState, type FormEvent } from "react";
import { changePassword, loginAccount, messageOf, setApiKey } from "@/lib/api";
import { Alert, Brand, Dialog } from "./ui";

export function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await loginAccount(String(form.get("email")), String(form.get("password")));
      await onDone();
    } catch (err) { setError(messageOf(err, "Sign in failed.")); } finally { setBusy(false); }
  }
  return (
    <main className="gate">
      <div className="gate-intro"><Brand note="Private edition" /><h1>Every figure, ticked back to its filing.</h1><p>Your own filings, in a workspace only you can open.</p></div>
      <form className="gate-form" onSubmit={(e) => void submit(e)}>
        <h2>Sign in</h2>
        <p className="muted">Use the account your organization gave you.</p>
        <label>Email address<input name="email" type="email" autoComplete="username" required autoFocus /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <Alert>{error}</Alert>}
        <button className="btn primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </main>
  );
}

export function AccessKey({ required, onClose, onSaved }: { required: boolean; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog title="Workspace access" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); setApiKey(String(new FormData(e.currentTarget).get("key")).trim()); onSaved(); }}>
        <p>{required ? "This workspace needs the access key its operator gave you." : "This workspace is open, so no key is needed. If an operator gave you one, enter it here."}</p>
        <label>Access key<input name="key" type="password" autoComplete="off" required={required} autoFocus /></label>
        <p className="muted">The key is kept in this tab only and is forgotten when you close it.</p>
        <button className="btn primary">Connect</button>
      </form>
    </Dialog>
  );
}

export function ChangePassword({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await changePassword(String(form.get("old")), String(form.get("new")));
      location.reload();
    } catch (err) { setError(messageOf(err)); setBusy(false); }
  }
  return (
    <Dialog title="Change password" onClose={onClose} busy={busy}>
      <form onSubmit={(e) => void submit(e)}>
        <p>You will be signed out everywhere and can sign in with the new password.</p>
        <label>Current password<input name="old" type="password" autoComplete="current-password" required autoFocus /></label>
        <label>New password, at least 12 characters<input name="new" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
        {error && <Alert>{error}</Alert>}
        <button className="btn primary" disabled={busy}>{busy ? "Changing…" : "Change password"}</button>
      </form>
    </Dialog>
  );
}
