(function () {
  "use strict";

  const DEMO = new URLSearchParams(location.search).has("demo");
  const TIMEOUT_MS = 4000;

  class ApiError extends Error {
    constructor(status, message) { super(message); this.status = status; }
  }

  async function request(method, path, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new ApiError(0, "Backend unreachable");
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 204) return null;
    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) throw new ApiError(res.status, (data && data.error) || res.statusText || "Request failed");
    return data;
  }

  const RealApi = {
    login: (username, password) => request("POST", "/api/auth/login", { username, password }),
    logout: () => request("POST", "/api/auth/logout"),
    me: () => request("GET", "/api/auth/me"),
    latest: () => request("GET", "/api/readings/latest"),
    history: (sensorId, hours) =>
      request("GET", `/api/readings/history?sensor_id=${encodeURIComponent(sensorId)}&hours=${hours}`),
    thresholds: () => request("GET", "/api/thresholds"),
    saveThresholds: (list) => request("PUT", "/api/thresholds", list),
  };

  const wrap = (impl) => Object.fromEntries(Object.entries(impl).map(([k, fn]) => [k, async (...a) => {
    try { return await fn(...a); } catch (e) { throw e instanceof ApiError ? e : new ApiError(e.status || 0, e.message); }
  }]));

  window.Api = DEMO ? wrap(window.MockApi) : RealApi;
  window.Api.isDemo = DEMO;
  window.ApiError = ApiError;
})();
