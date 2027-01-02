<!--
  Account profile and security controls for one signed-in Account: Display name, Password change, Recovery key
  rotation, Server status, Manage server shortcut (for Admins), and Log out. Shared by Desktop and Mobile Accounts.
-->
<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import {
    initialOf,
    type Account,
    type AccountCatalog,
    type Bridge,
    type ServerDirectory,
    type UnlockResult,
  } from "../../bridge";
  import { newRecoveryWords } from "../../recovery-words";
  import { newPasswordProblems, PASSWORD_HINT, waitWords } from "../credentials";
  import { describeConnection } from "../format";
  import { formatShortDate, personDisplayName } from "../server-admin";
  import type { ActingAccount, DirectoryActionTicket } from "../settings-directories.svelte";
  import Icon from "./Icon.svelte";

  let {
    layout = "desktop",
    bridge,
    entry,
    directory,
    admin,
    onmanage,
    onbeginaction,
    ondirectory,
    onlogout,
  }: {
    layout?: "desktop" | "mobile";
    bridge: Pick<Bridge, "accounts">;
    entry: AccountCatalog;
    directory: ServerDirectory | undefined;
    admin: boolean;
    onmanage?: () => void;
    onbeginaction: (acting: ActingAccount) => DirectoryActionTicket;
    ondirectory: (ticket: DirectoryActionTicket, directory: ServerDirectory) => void;
    onlogout: (account: Account) => Promise<void>;
  } = $props();

  const account = $derived(entry.account);
  const connection = $derived(describeConnection(entry.connection, account.serverName));
  const host = $derived(new URL(account.serverAddress).host);
  const avatar = $derived(initialOf(account.displayName, initialOf(account.username, "?")));

  let nameDraft = $state(untrack(() => account.displayName));
  let lastSyncedName = untrack(() => account.displayName);
  let nameBusy = $state(false);
  let nameNotice = $state<string>();
  let nameProblem = $state<string>();

  let passwordOpen = $state(false);
  let currentPassword = $state("");
  let nextPassword = $state("");
  let confirmPassword = $state("");
  let passwordBusy = $state(false);
  let passwordNotice = $state<string>();
  let passwordProblem = $state<string>();
  let currentPasswordEl = $state<HTMLInputElement>();
  let changePasswordBtnEl = $state<HTMLButtonElement>();

  let recoveryOpen = $state(false);
  let recoveryWords = $state<string[]>([]);
  let recoverySaved = $state(false);
  let recoveryCopied = $state(false);
  let recoveryPassword = $state("");
  let recoveryBusy = $state(false);
  let recoveryNotice = $state<string>();
  let recoveryProblem = $state<string>();
  let recoveryPasswordEl = $state<HTMLInputElement>();
  let copyRecoveryBtnEl = $state<HTMLButtonElement>();
  let rotateRecoveryBtnEl = $state<HTMLButtonElement>();
  let recoveryEpoch = 0;

  let loggingOut = $state(false);
  let logoutProblem = $state<string>();
  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
  });

  // Follow external display-name updates (e.g. from another Device or an earlier in-flight save) when untouched.
  $effect(() => {
    const incoming = account.displayName;
    if (incoming === lastSyncedName) return;
    untrack(() => {
      if (nameDraft === lastSyncedName) nameDraft = incoming;
    });
    lastSyncedName = incoming;
  });

  const nameChanged = $derived(nameDraft.trim() !== account.displayName.trim());

  function describeUnlockFailure(result: Exclude<UnlockResult, { kind: "ok" }>): string {
    if (result.kind === "wrong-password") return "Current password is wrong.";
    return waitWords(result.seconds);
  }

  async function saveDisplayName(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (nameBusy || !nameChanged) return;
    nameBusy = true;
    nameNotice = undefined;
    nameProblem = undefined;
    const targetId = entry.accountId;
    const target = account;
    const trimmed = nameDraft.trim();
    const ticket = onbeginaction({ accountId: targetId, serverAddress: target.serverAddress });
    try {
      const updated = await bridge.accounts.changeDisplayName(target.serverAddress, target.username, trimmed);
      ondirectory(ticket, updated);
      if (destroyed) return;
      if (nameDraft.trim() === trimmed) nameDraft = trimmed;
      lastSyncedName = trimmed;
      nameNotice = "Display name saved.";
    } catch (error: unknown) {
      if (destroyed) return;
      nameProblem = error instanceof Error ? error.message : String(error);
    } finally {
      if (!destroyed) nameBusy = false;
    }
  }

  async function submitPassword(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (passwordBusy) return;
    passwordNotice = undefined;
    passwordProblem = undefined;
    if (currentPassword === "") {
      passwordProblem = "Enter your current password.";
      return;
    }
    const check = newPasswordProblems(nextPassword, confirmPassword);
    if (check.password !== undefined || check.confirmation !== undefined) {
      passwordProblem = check.password ?? check.confirmation;
      return;
    }
    passwordBusy = true;
    const target = account;
    try {
      const result = await bridge.accounts.changePassword(
        target.serverAddress,
        target.username,
        currentPassword,
        nextPassword,
      );
      if (destroyed) return;
      if (result.kind !== "ok") {
        passwordProblem = describeUnlockFailure(result);
        void tick().then(() => currentPasswordEl?.focus());
        return;
      }
      currentPassword = "";
      nextPassword = "";
      confirmPassword = "";
      passwordOpen = false;
      passwordNotice = "Password updated.";
      void tick().then(() => changePasswordBtnEl?.focus());
    } catch (error: unknown) {
      if (destroyed) return;
      passwordProblem = error instanceof Error ? error.message : String(error);
      void tick().then(() => currentPasswordEl?.focus());
    } finally {
      if (!destroyed) passwordBusy = false;
    }
  }

  function openPasswordForm(): void {
    passwordOpen = true;
    passwordNotice = undefined;
    passwordProblem = undefined;
    void tick().then(() => currentPasswordEl?.focus());
  }

  function cancelPasswordForm(): void {
    passwordOpen = false;
    currentPassword = "";
    nextPassword = "";
    confirmPassword = "";
    passwordProblem = undefined;
    void tick().then(() => changePasswordBtnEl?.focus());
  }

  function startRecoveryRotation(): void {
    recoveryEpoch++;
    recoveryWords = newRecoveryWords();
    recoverySaved = false;
    recoveryCopied = false;
    recoveryPassword = "";
    recoveryNotice = undefined;
    recoveryProblem = undefined;
    recoveryOpen = true;
    void tick().then(() => copyRecoveryBtnEl?.focus());
  }

  function cancelRecoveryRotation(): void {
    recoveryEpoch++;
    recoveryOpen = false;
    recoveryWords = [];
    recoverySaved = false;
    recoveryCopied = false;
    recoveryPassword = "";
    recoveryProblem = undefined;
    void tick().then(() => rotateRecoveryBtnEl?.focus());
  }

  async function copyRecoveryWords(): Promise<void> {
    const epoch = recoveryEpoch;
    const text = recoveryWords.join(" ");
    recoveryCopied = false;
    recoveryProblem = undefined;
    try {
      await navigator.clipboard.writeText(text);
      if (destroyed || epoch !== recoveryEpoch) return;
      recoveryCopied = true;
    } catch {
      if (destroyed || epoch !== recoveryEpoch) return;
      recoveryProblem = "Couldn't copy to clipboard. Write the 12 words down instead.";
    }
  }

  async function submitRecoveryRotation(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (recoveryBusy) return;
    recoveryNotice = undefined;
    recoveryProblem = undefined;
    if (!recoverySaved) {
      recoveryProblem = "Confirm that you saved the new 12-word recovery key first.";
      return;
    }
    if (recoveryPassword === "") {
      recoveryProblem = "Enter your current password to replace your recovery key.";
      return;
    }
    recoveryBusy = true;
    const target = account;
    const words = [...recoveryWords];
    try {
      const result = await bridge.accounts.replaceRecoveryKey(
        target.serverAddress,
        target.username,
        recoveryPassword,
        words,
      );
      if (destroyed) return;
      if (result.kind !== "ok") {
        recoveryProblem = describeUnlockFailure(result);
        void tick().then(() => recoveryPasswordEl?.focus());
        return;
      }
      recoveryPassword = "";
      recoveryWords = [];
      recoverySaved = false;
      recoveryCopied = false;
      recoveryOpen = false;
      recoveryNotice = "Recovery key replaced.";
      void tick().then(() => rotateRecoveryBtnEl?.focus());
    } catch (error: unknown) {
      if (destroyed) return;
      recoveryProblem = error instanceof Error ? error.message : String(error);
      void tick().then(() => recoveryPasswordEl?.focus());
    } finally {
      if (!destroyed) recoveryBusy = false;
    }
  }

  async function handleLogout(): Promise<void> {
    if (loggingOut) return;
    loggingOut = true;
    logoutProblem = undefined;
    try {
      await onlogout(account);
    } catch (error: unknown) {
      logoutProblem = error instanceof Error ? error.message : String(error);
    } finally {
      loggingOut = false;
    }
  }
</script>

<div class="account" class:mobile={layout === "mobile"}>
  <div class="identity">
    <span class="avatar" aria-hidden="true">{avatar}</span>
    <div class="who">
      <strong class="who-name">{personDisplayName(account)}</strong>
      <span class="sub">@{account.username}</span>
    </div>
    {#if admin}<span class="tag admin">Admin</span>{/if}
  </div>

  <dl class="facts">
    <dt>Server</dt>
    <dd>{account.serverName} <span class="mono host">{host}</span></dd>
    <dt>Status</dt>
    <dd><span class="dot {connection.tone}" aria-hidden="true"></span>{connection.statusLabel}</dd>
  </dl>

  {#if directory?.kind === "deleted"}
    <p class="warning notice" role="status">
      An admin deleted this account. They can undo it until {formatShortDate(directory.heldUntil)}.
    </p>
  {/if}

  <section class="section" aria-label="Profile">
    <h3>Display name</h3>
    <form class="inline-form" onsubmit={(event) => void saveDisplayName(event)}>
      <input
        type="text"
        aria-label="Display name"
        placeholder={account.username}
        maxlength="120"
        disabled={nameBusy}
        bind:value={nameDraft}
        oninput={() => {
          nameNotice = undefined;
          nameProblem = undefined;
        }}
      />
      <button type="submit" class="secondary" disabled={nameBusy || !nameChanged}>
        {nameBusy ? "Saving…" : "Save"}
      </button>
    </form>
    {#if nameNotice !== undefined}<p class="status-ok" role="status">{nameNotice}</p>{/if}
    {#if nameProblem !== undefined}<p class="alert" role="alert">{nameProblem}</p>{/if}
  </section>

  <section class="section" aria-label="Security">
    <h3>Security</h3>

    <div class="security-item">
      <div class="security-row">
        <div>
          <div class="item-title">Password</div>
          <div class="item-sub">Re-wraps your encryption keys with a new password.</div>
        </div>
        {#if !passwordOpen}
          <button bind:this={changePasswordBtnEl} type="button" class="secondary" onclick={openPasswordForm}>
            Change password
          </button>
        {/if}
      </div>
      {#if passwordNotice !== undefined}<p class="status-ok" role="status">{passwordNotice}</p>{/if}
      {#if passwordOpen}
        <form class="stack-form" onsubmit={(event) => void submitPassword(event)}>
          <label class="field">
            <span>Current password</span>
            <input
              bind:this={currentPasswordEl}
              type="password"
              autocomplete="current-password"
              disabled={passwordBusy}
              bind:value={currentPassword}
            />
          </label>
          <div class="field">
            <label class="field">
              <span>New password</span>
              <input type="password" autocomplete="new-password" disabled={passwordBusy} bind:value={nextPassword} />
            </label>
            <span class="hint">{PASSWORD_HINT}</span>
          </div>
          <label class="field">
            <span>Confirm new password</span>
            <input type="password" autocomplete="new-password" disabled={passwordBusy} bind:value={confirmPassword} />
          </label>
          {#if passwordProblem !== undefined}<p class="alert" role="alert">{passwordProblem}</p>{/if}
          <div class="form-actions">
            <button type="submit" class="primary" disabled={passwordBusy}>
              {passwordBusy ? "Updating…" : "Update password"}
            </button>
            <button type="button" class="quiet" disabled={passwordBusy} onclick={cancelPasswordForm}>Cancel</button>
          </div>
        </form>
      {/if}
    </div>

    <div class="security-item">
      <div class="security-row">
        <div>
          <div class="item-title">Recovery key</div>
          <div class="item-sub">Generates a fresh 12-word recovery phrase and invalidates the old one.</div>
        </div>
        {#if !recoveryOpen}
          <button bind:this={rotateRecoveryBtnEl} type="button" class="secondary" onclick={startRecoveryRotation}>
            Rotate recovery key
          </button>
        {/if}
      </div>
      {#if recoveryNotice !== undefined}<p class="status-ok" role="status">{recoveryNotice}</p>{/if}
      {#if recoveryOpen}
        <form class="stack-form" onsubmit={(event) => void submitRecoveryRotation(event)}>
          <ol class="words" aria-label="New recovery key">
            {#each recoveryWords as word, index (index)}
              <li><span class="word-num">{index + 1}.</span> <span class="mono">{word}</span></li>
            {/each}
          </ol>
          <div class="word-actions">
            <button
              bind:this={copyRecoveryBtnEl}
              type="button"
              class="secondary"
              onclick={() => void copyRecoveryWords()}
            >
              <Icon name="copy" />
              <span>{recoveryCopied ? "Copied" : "Copy recovery key"}</span>
            </button>
          </div>
          <label class="check">
            <input type="checkbox" disabled={recoveryBusy} bind:checked={recoverySaved} />
            <span>I have saved these 12 words in a safe place.</span>
          </label>
          <label class="field">
            <span>Current password</span>
            <input
              bind:this={recoveryPasswordEl}
              type="password"
              autocomplete="current-password"
              disabled={recoveryBusy}
              bind:value={recoveryPassword}
            />
          </label>
          {#if recoveryProblem !== undefined}<p class="alert" role="alert">{recoveryProblem}</p>{/if}
          <div class="form-actions">
            <button type="submit" class="primary" disabled={recoveryBusy || !recoverySaved}>
              {recoveryBusy ? "Replacing…" : "Replace recovery key"}
            </button>
            <button type="button" class="quiet" disabled={recoveryBusy} onclick={cancelRecoveryRotation}>Cancel</button>
          </div>
        </form>
      {/if}
    </div>
  </section>

  {#if logoutProblem !== undefined}<p class="alert" role="alert">{logoutProblem}</p>{/if}

  <div class="account-actions">
    {#if admin && onmanage !== undefined}
      <button type="button" class="secondary" onclick={onmanage}>Manage server</button>
    {/if}
    <button type="button" class="quiet logout" disabled={loggingOut} onclick={() => void handleLogout()}>
      {loggingOut ? "Logging out…" : "Log out"}
    </button>
  </div>
</div>

<style>
  .account {
    display: flex;
    flex-direction: column;
    gap: 18px;
    min-width: 0;
  }

  .identity {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .avatar {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 10px;
    font-size: 1.6rem;
    font-weight: 600;
    color: var(--accent-text);
    background: var(--accent-tint);
    flex: none;
  }

  .who {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }

  .who-name {
    font-size: 1.5rem;
    color: var(--tx);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    overflow: hidden;
    font-size: 1.25rem;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tag.admin {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 1.1rem;
    font-weight: 600;
    color: var(--accent-text);
    background: var(--accent-tint);
    flex: none;
  }

  .facts {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 6px 16px;
    margin: 0;
    padding: 12px 14px;
    border-radius: 10px;
    background: var(--bg-3);
    font-size: 1.3rem;
  }

  .account.mobile .facts,
  .account.mobile .security-item {
    background: var(--bg-2);
  }

  .facts dt {
    color: var(--tx-4);
  }

  .facts dd {
    min-width: 0;
    margin: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    overflow-wrap: anywhere;
    color: var(--tx);
  }

  .host {
    min-width: 0;
    overflow: hidden;
    font-size: 1.2rem;
    color: var(--tx-4);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex: none;
  }

  .dot.ok {
    background: var(--moss-text);
  }

  .dot.pending {
    background: var(--accent);
  }

  .dot.error {
    background: var(--ember-text);
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 12px;
    border-top: 1px solid var(--bg-3);
  }

  h3 {
    margin: 0;
    font-size: 1.2rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--tx-4);
  }

  .inline-form {
    display: flex;
    gap: 8px;
  }

  .inline-form input {
    flex: 1;
    min-width: 0;
  }

  .security-item {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
    border-radius: 10px;
    background: var(--bg-3);
  }

  .security-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .item-title {
    font-size: 1.35rem;
    font-weight: 600;
    color: var(--tx);
  }

  .item-sub {
    font-size: 1.2rem;
    color: var(--tx-3);
  }

  .stack-form {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 6px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 1.25rem;
    color: var(--tx-2);
  }

  .hint {
    font-size: 1.15rem;
    color: var(--tx-4);
  }

  .words {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px 10px;
    margin: 0;
    padding: 10px 12px;
    list-style: none;
    border-radius: 8px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    font-size: 1.25rem;
  }

  .account.mobile .words {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .word-num {
    color: var(--tx-4);
    font-size: 1.1rem;
  }

  .word-actions {
    display: flex;
  }

  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 1.3rem;
    color: var(--tx-2);
    cursor: pointer;
  }

  .check input {
    width: auto;
  }

  .form-actions,
  .account-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .account-actions {
    padding-top: 8px;
    border-top: 1px solid var(--bg-3);
  }

  .primary,
  .secondary,
  .quiet {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 7px 14px;
    border-radius: 8px;
    font-size: 1.3rem;
    font-weight: 500;
  }

  .account.mobile .primary,
  .account.mobile .secondary,
  .account.mobile .quiet {
    min-height: 44px;
    font-size: 1.4rem;
  }

  .primary {
    color: var(--on-accent);
    background: var(--accent);
  }

  .primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .secondary {
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid var(--bg-4);
  }

  .secondary:hover:not(:disabled) {
    background: var(--bg-4);
  }

  .quiet {
    color: var(--tx-3);
    background: transparent;
  }

  .quiet:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-3);
  }

  .logout {
    color: var(--ember-text);
  }

  .status-ok {
    margin: 0;
    font-size: 1.25rem;
    color: var(--moss-text);
  }

  .alert {
    margin: 0;
    padding: 8px 10px;
    border-radius: 8px;
    font-size: 1.25rem;
    color: var(--ember-on-tint);
    background: var(--ember-tint);
  }

  .warning.notice {
    margin: 0;
    padding: 10px 12px;
    border-radius: 8px;
    font-size: 1.3rem;
    color: var(--clay-text);
    background: var(--clay-tint);
  }
</style>
