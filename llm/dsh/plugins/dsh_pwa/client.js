window.__ModuleLoader__.load({
  id: "@local/dsh_pwa",
  factory(require) {
    const React = require("react");
    const h = React.createElement;

    const apiUrl = (path) =>
      new URL("./api/pwa/" + path, document.baseURI).href;
    const RENEW_INTERVAL_MS = 6 * 60 * 60 * 1000;

    const renewSession = () =>
      fetch(apiUrl("renew"), {
        method: "POST",
        credentials: "same-origin",
      }).catch(() => undefined);

    const urlBase64ToUint8Array = (value) => {
      const padding = "=".repeat((4 - (value.length % 4)) % 4);
      const base64 = (value + padding)
        .replaceAll("-", "+")
        .replaceAll("_", "/");
      const raw = window.atob(base64);
      const output = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
      return output;
    };

    const isIos = () =>
      /iPad|iPhone|iPod/u.test(window.navigator.userAgent) ||
      (window.navigator.platform === "MacIntel" &&
        window.navigator.maxTouchPoints > 1);

    const isStandalone = () =>
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;

    const isSupported = () =>
      "serviceWorker" in window.navigator &&
      "PushManager" in window &&
      "Notification" in window;

    function PwaDockButton() {
      const [mode, setMode] = React.useState("loading");
      const [busy, setBusy] = React.useState(false);
      const [message, setMessage] = React.useState("");

      const refreshMode = React.useCallback(async () => {
        if (isIos() && !isStandalone()) {
          setMode("ios-install");
          return;
        }
        if (!isSupported()) {
          setMode("unsupported");
          return;
        }
        if (Notification.permission === "denied") {
          setMode("denied");
          return;
        }
        const registration = await window.navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        setMode(subscription ? "subscribed" : "unsubscribed");
      }, []);

      React.useEffect(() => {
        void refreshMode().catch(() => undefined);
        const onVisibilityChange = () => {
          if (document.visibilityState === "visible") {
            void refreshMode().catch(() => undefined);
          }
        };
        document.addEventListener("visibilitychange", onVisibilityChange);
        return () => {
          document.removeEventListener("visibilitychange", onVisibilityChange);
        };
      }, [refreshMode]);

      const subscribe = async () => {
        setBusy(true);
        setMessage("");
        let browserSubscription;
        try {
          const permission = await Notification.requestPermission();
          if (permission === "denied") {
            setMode("denied");
            return;
          }
          if (permission !== "granted")
            throw new Error("permission not granted");
          const registration = await window.navigator.serviceWorker.ready;
          const vapidResponse = await fetch(apiUrl("vapid-public"), {
            credentials: "same-origin",
          });
          if (!vapidResponse.ok)
            throw new Error("vapid-public failed: " + vapidResponse.status);
          const vapid = await vapidResponse.json();
          const subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapid.publicKey),
          });
          browserSubscription = subscription;
          const json = subscription.toJSON();
          const postResponse = await fetch(apiUrl("subscriptions"), {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
          });
          if (!postResponse.ok)
            throw new Error("subscription post failed: " + postResponse.status);
          setMode("subscribed");
        } catch (error) {
          if (browserSubscription) {
            await browserSubscription.unsubscribe().catch(() => undefined);
          }
          setMessage("有効化に失敗しました");
          await refreshMode().catch(() => undefined);
        } finally {
          setBusy(false);
        }
      };

      const unsubscribe = async () => {
        setBusy(true);
        setMessage("");
        try {
          const registration = await window.navigator.serviceWorker.ready;
          const subscription = await registration.pushManager.getSubscription();
          if (subscription) {
            const endpoint = subscription.endpoint;
            const removed = await subscription.unsubscribe();
            if (!removed) throw new Error("unsubscribe returned false");
            const deleteResponse = await fetch(apiUrl("subscriptions"), {
              method: "DELETE",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ endpoint }),
            });
            if (!deleteResponse.ok)
              throw new Error(
                "subscription delete failed: " + deleteResponse.status,
              );
          }
          setMode("unsubscribed");
        } catch (error) {
          setMessage("解除に失敗しました");
          await refreshMode().catch(() => undefined);
        } finally {
          setBusy(false);
        }
      };

      const sendTest = async () => {
        setBusy(true);
        setMessage("");
        try {
          const response = await fetch(apiUrl("test"), {
            method: "POST",
            credentials: "same-origin",
          });
          if (!response.ok)
            throw new Error("test push failed: " + response.status);
          const result = await response.json().catch(() => undefined);
          setMessage(
            result?.sent > 0
              ? "テスト通知を送信しました"
              : "テスト通知に失敗しました",
          );
        } catch (error) {
          setMessage("テスト通知に失敗しました");
        } finally {
          setBusy(false);
        }
      };

      if (
        mode === "loading" ||
        mode === "unsupported" ||
        mode === "ios-install"
      )
        return null;

      const style = {
        color: "inherit",
        background: "transparent",
        border: "1px solid var(--dsw-alias-border-l1, currentColor)",
        borderRadius: "999px",
        padding: "2px 10px",
        fontSize: "12px",
        lineHeight: "1.6",
        cursor: "pointer",
        whiteSpace: "nowrap",
      };
      const textStyle = {
        ...style,
        cursor: "default",
        borderColor: "transparent",
      };
      const rowStyle = {
        display: "inline-flex",
        justifyContent: "center",
        flexWrap: "wrap",
        gap: "8px",
        padding: "8px 16px 4px",
      };

      if (mode === "denied") {
        return h(
          "span",
          { style: { ...textStyle, ...rowStyle } },
          "通知はブロックされています。設定アプリで通知を許可してください",
        );
      }
      if (mode === "subscribed") {
        return h("span", { style: rowStyle }, [
          h(
            "button",
            {
              key: "off",
              type: "button",
              disabled: busy,
              onClick: () => void unsubscribe(),
              style,
            },
            busy ? "処理中…" : "通知を切る",
          ),
          " ",
          h(
            "button",
            {
              key: "test",
              type: "button",
              disabled: busy,
              onClick: () => void sendTest(),
              style,
            },
            busy ? "処理中…" : "テスト通知",
          ),
          message ? h("span", { key: "message" }, " " + message) : null,
        ]);
      }
      return h("span", { style: rowStyle }, [
        h(
          "button",
          {
            key: "on",
            type: "button",
            disabled: busy,
            onClick: () => void subscribe(),
            style,
          },
          busy ? "処理中…" : "通知を有効にする",
        ),
        message ? h("span", { key: "message" }, " " + message) : null,
      ]);
    }

    function PwaHeroFrame({ hero, children }) {
      const frameRef = React.useRef(null);
      const registrationRef = React.useRef(null);
      const rowRef = React.useRef(null);

      const currentSessionId = () => {
        const root = frameRef.current;
        if (!root || typeof root.closest !== "function") return null;
        const owner = root.closest("[data-conversation-session]");
        if (!owner) return null;
        return owner.dataset.conversationSession || null;
      };

      const postState = React.useCallback((sessionId) => {
        const messageToWorker = { type: "dsh-pwa:state", sessionId };
        const registration = registrationRef.current;
        if (registration && registration.active)
          registration.active.postMessage(messageToWorker);
        if (
          window.navigator.serviceWorker &&
          window.navigator.serviceWorker.controller
        ) {
          window.navigator.serviceWorker.controller.postMessage(
            messageToWorker,
          );
        }
      }, []);

      const reportState = React.useCallback(() => {
        postState(currentSessionId());
      }, [postState]);

      React.useEffect(() => {
        if ("serviceWorker" in window.navigator) {
          void window.navigator.serviceWorker.ready
            .then((registration) => {
              registrationRef.current = registration;
            })
            .catch(() => undefined);
        }
        const timer = window.setInterval(
          () => void renewSession(),
          RENEW_INTERVAL_MS,
        );
        const onVisibilityChange = () => {
          if (document.visibilityState === "visible") {
            void renewSession();
            reportState();
          }
        };
        document.addEventListener("visibilitychange", onVisibilityChange);
        reportState();
        return () => {
          window.clearInterval(timer);
          document.removeEventListener("visibilitychange", onVisibilityChange);
        };
      }, [reportState]);

      React.useEffect(() => {
        reportState();
      });

      React.useEffect(() => () => postState(null), [postState]);

      React.useEffect(() => {
        const row = rowRef.current;
        if (!row || !row.parentNode) return undefined;
        const originalParent = row.parentNode;
        const ownerRoot =
          typeof row.closest === "function"
            ? row.closest("[data-conversation-session]")
            : null;
        const seat =
          (ownerRoot
            ? ownerRoot.querySelector("[data-composer-seat]")
            : null) || document.querySelector("[data-composer-seat]");
        if (seat && seat.parentNode && seat !== row && !seat.contains(row)) {
          seat.after(row);
        }
        return () => {
          originalParent.appendChild(row);
        };
      }, [hero]);

      return h(
        "div",
        { ref: frameRef, style: { display: "contents" } },
        children,
        hero
          ? h(
              "div",
              {
                ref: rowRef,
                style: { display: "flex", justifyContent: "center" },
              },
              h(PwaDockButton, null),
            )
          : null,
      );
    }

    return {
      inject: ["slots"],
      apply(ctx) {
        if ("serviceWorker" in window.navigator) {
          const onServiceWorkerMessage = (event) => {
            const data = event.data;
            if (!data || data.type !== "dsh-pwa:open-session") return;
            if (typeof data.sessionId !== "string" || data.sessionId === "")
              return;
            const navigation =
              typeof ctx.get === "function"
                ? ctx.get("uiWorkspace")
                : undefined;
            const uiWorkspace = navigation ?? ctx.uiWorkspace;
            if (uiWorkspace && typeof uiWorkspace.openSession === "function") {
              uiWorkspace.openSession(data.sessionId);
            }
          };
          window.navigator.serviceWorker.addEventListener(
            "message",
            onServiceWorkerMessage,
          );
          if (typeof ctx.effect === "function") {
            ctx.effect(
              () => () =>
                window.navigator.serviceWorker.removeEventListener(
                  "message",
                  onServiceWorkerMessage,
                ),
            );
          }
          void window.navigator.serviceWorker
            .register(new URL("./sw.js", document.baseURI).href)
            .catch(() => undefined);
        }
        void renewSession();
        ctx.slots.inject("conversation.hero.frame", () =>
          ctx.slots.register(
            {
              name: "conversation.hero.frame",
              id: "dsh_pwa",
            },
            PwaHeroFrame,
          ),
        );
      },
    };
  },
});
