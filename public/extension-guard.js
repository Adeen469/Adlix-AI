(function () {
  if (typeof window === "undefined") return;

  function isExternalWalletExtensionError(reason) {
    if (!reason) return false;
    var msg = typeof reason === "string" ? reason : String(reason.message || reason);
    var stack = typeof reason === "object" && reason.stack ? String(reason.stack) : "";
    var fromExtension =
      stack.indexOf("chrome-extension://") !== -1 ||
      stack.indexOf("moz-extension://") !== -1 ||
      stack.indexOf("safari-extension://") !== -1;

    if (fromExtension && (msg.indexOf("MetaMask") !== -1 || msg.indexOf("ethereum") !== -1)) {
      return true;
    }
    if (msg.indexOf("Failed to connect to MetaMask") !== -1) {
      return true;
    }
    return false;
  }

  window.addEventListener(
    "unhandledrejection",
    function (event) {
      if (isExternalWalletExtensionError(event.reason)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );

  window.addEventListener(
    "error",
    function (event) {
      var filename = event && event.filename ? String(event.filename) : "";
      var message = event && event.message ? String(event.message) : "";
      var fromExtension =
        filename.indexOf("chrome-extension://") === 0 ||
        filename.indexOf("moz-extension://") === 0 ||
        filename.indexOf("safari-extension://") === 0;
      if (
        (fromExtension && message.indexOf("MetaMask") !== -1) ||
        message.indexOf("Failed to connect to MetaMask") !== -1
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );
})();
