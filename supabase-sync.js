// supabase-sync.js — Supabase 自動雲端同步模組（已帶入 Lii 專案設定）
(() => {
  const SUPABASE_URL = "https://gjaictnntcwqbzagztzq.supabase.co";
  const SUPABASE_KEY = "sb_publishable_HbDxklQpV1QyGG0eZYMQWg_fgl0Rqgw";
  const WORKSPACE_KEY = "tws-overtime-sync-v1";

  const EXCLUDE_KEYS = new Set(["__sb_boot_reloaded"]);
  const isSyncKey = (k) =>
    typeof k === "string" && !EXCLUDE_KEYS.has(k) && !k.startsWith("sb-");

  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

  const origSetItem = localStorage.setItem.bind(localStorage);
  const origRemoveItem = localStorage.removeItem.bind(localStorage);

  let isApplyingRemote = false;
  let saveTimer = null;
  let lastRemoteTs = 0;
  let dirtyPending = false;

  const updatePill = (text, color = "#16a34a") => {
    const pill = document.querySelector(".status-pill");
    if (!pill) return;
    const dot = pill.querySelector(".dot");
    if (dot) dot.style.background = color;
    let tag = pill.querySelector("[data-sb-status]");
    if (!tag) {
      tag = document.createElement("span");
      tag.dataset.sbStatus = "1";
      tag.style.marginLeft = "4px";
      pill.appendChild(tag);
    }
    tag.textContent = `· ${text}`;
  };

  const collectPayload = () => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (isSyncKey(k)) out[k] = localStorage.getItem(k);
    }
    return out;
  };

  const pushNow = async () => {
    const payload = collectPayload();
    const updatedAt = new Date().toISOString();
    updatePill("雲端儲存中", "#d97706");

    const { error } = await sb
      .from("app_sync_state")
      .upsert(
        { workspace_key: WORKSPACE_KEY, payload, updated_at: updatedAt },
        { onConflict: "workspace_key" }
      );

    if (error) {
      console.error("[Supabase Sync] 寫入失敗:", error);
      dirtyPending = true;
      updatePill("離線/待重試", "#dc2626");
      return;
    }
    dirtyPending = false;
    lastRemoteTs = Date.parse(updatedAt);
    updatePill("已自動存雲端", "#16a34a");
  };

  const schedulePush = () => {
    if (isApplyingRemote) return;
    dirtyPending = true;
    clearTimeout(saveTimer);
    updatePill("待同步", "#0284c7");
    saveTimer = setTimeout(pushNow, 700);
  };

  localStorage.setItem = (k, v) => {
    origSetItem(k, v);
    if (isSyncKey(k)) schedulePush();
  };
  localStorage.removeItem = (k) => {
    origRemoveItem(k);
    if (isSyncKey(k)) schedulePush();
  };

  const applyRemote = (payload, updatedAt) => {
    if (!payload || typeof payload !== "object") return;
    isApplyingRemote = true;
    try {
      const keysToRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (isSyncKey(k) && !(k in payload)) keysToRemove.push(k);
      }
      keysToRemove.forEach((k) => origRemoveItem(k));

      Object.entries(payload).forEach(([k, v]) => {
        if (isSyncKey(k) && typeof v === "string") origSetItem(k, v);
      });
      if (updatedAt) lastRemoteTs = Date.parse(updatedAt);
    } finally {
      isApplyingRemote = false;
    }
  };

  const bootSync = async () => {
    updatePill("載入雲端中", "#0284c7");
    const { data, error } = await sb
      .from("app_sync_state")
      .select("payload, updated_at")
      .eq("workspace_key", WORKSPACE_KEY)
      .maybeSingle();

    if (error) {
      console.error("[Supabase Sync] 讀取失敗:", error);
      updatePill("本機快取", "#d97706");
      return;
    }

    if (!data) {
      if (Object.keys(collectPayload()).length > 0) await pushNow();
      else updatePill("雲端就緒", "#16a34a");
      return;
    }

    const localStr = JSON.stringify(collectPayload());
    const remoteStr = JSON.stringify(data.payload || {});
    lastRemoteTs = Date.parse(data.updated_at || 0);

    if (localStr !== remoteStr && !sessionStorage.getItem("__sb_boot_reloaded")) {
      sessionStorage.setItem("__sb_boot_reloaded", "1");
      applyRemote(data.payload, data.updated_at);
      location.reload();
      return;
    }
    sessionStorage.removeItem("__sb_boot_reloaded");
    updatePill("雲端已同步", "#16a34a");
  };

  sb.channel("sync-" + WORKSPACE_KEY)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "app_sync_state",
        filter: `workspace_key=eq.${WORKSPACE_KEY}`,
      },
      (chg) => {
        const row = chg.new;
        if (!row) return;
        const ts = Date.parse(row.updated_at || 0);
        if (ts > lastRemoteTs) {
          applyRemote(row.payload, row.updated_at);
          updatePill("已同步遠端變更", "#16a34a");
        }
      }
    )
    .subscribe();

  window.addEventListener("online", () => {
    if (dirtyPending) pushNow();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && (saveTimer || dirtyPending)) {
      clearTimeout(saveTimer);
      pushNow();
    }
  });

  window.supabaseSync = { push: pushNow, pull: bootSync };
  window.addEventListener("DOMContentLoaded", bootSync);
})();
