/* Shared helpers for bus-app pages (auth, refresh, navbar UX).
   Keeps behavior consistent across index/map/report without duplicating inline scripts. */

(() => {
    'use strict';

    const DEFAULT_BACKEND_URL = 'http://localhost:8081';
    const LOGIN_URL = '/bus-app/security/login/login.html';

    const config = globalThis.BusAppConfig ?? {};

    const originalFetch = globalThis.fetch;

    // Expose BACKEND_URL as a global (used by existing inline scripts)
    if (!globalThis.BACKEND_URL) {
        globalThis.BACKEND_URL = DEFAULT_BACKEND_URL;
    }

    let refreshPromise = null;
    let redirectScheduled = false;

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = String(text ?? '');
        return div.innerHTML;
    }

    function showError(title, message) {
        const alertHTML = `
            <div class="alert alert-warning alert-dismissible fade show" role="alert" style="position: fixed; top: 20px; right: 20px; z-index: 9999; min-width: 300px; box-shadow: 0 4px 12px rgba(0,0,0,0.15);">
                <strong>${escapeHtml(title)}</strong><br>
                <small>${escapeHtml(message)}</small>
                <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button>
            </div>
        `;
        document.body.insertAdjacentHTML('afterbegin', alertHTML);
    }

    function redirectToLogin(message = 'Please login to continue.', delayMs = 1500) {
        if (redirectScheduled) {
            return;
        }

        if (config.redirectToLogin === false) {
            return;
        }

        redirectScheduled = true;

        const shouldShowAlert = config.showSessionExpiredAlert !== false;
        if (shouldShowAlert) {
            // Prefer page-defined UX if present, else fall back.
            if (typeof globalThis.showError === 'function') {
                globalThis.showError('Session expired', message);
            } else {
                showError('Session expired', message);
            }
        }

        setTimeout(() => {
            globalThis.location.href = LOGIN_URL;
        }, delayMs);
    }

    function isAuthEndpoint(url) {
        const requestUrl = typeof url === 'string' ? url : url?.url || '';
        // Avoid refresh loops for any auth endpoints.
        return requestUrl.includes('/api/auth/');
    }

 async function refreshAccessToken() {
    if (!refreshPromise) {
        refreshPromise = originalFetch(`${globalThis.BACKEND_URL}/api/auth/refresh`, {
            method: 'POST',
            credentials: 'include'
        })
        .then(res => {
            if (!res.ok) throw new Error('Refresh token expired or missing');
            return res.json(); // or res.text() / omit if cookie-only
        })
        .catch(err => {
            // Don't cache failures — clear immediately so next call can retry
            // but still propagate the error to all current waiters
            throw err;
        })
        .finally(() => {
            refreshPromise = null;
        });
    }

    return await refreshPromise;
}

    const smartFetch = async (url, options = {}) => {
        const requestOptions = { ...options, credentials: 'include' };

        if (isAuthEndpoint(url)) {
            return originalFetch(url, requestOptions);
        }

        let response = await originalFetch(url, requestOptions);

        if (response.status !== 401) {
            if (response.status === 403) {
                const shouldShowAlert = config.showAccessDeniedAlert !== false;
                if (shouldShowAlert) {
                    if (typeof globalThis.showError === 'function') {
                        globalThis.showError('Access Denied', 'You do not have permission to access this resource.');
                    } else {
                        showError('Access Denied', 'You do not have permission to access this resource.');
                    }
                }
            }
            return response;
        }

        try {
            await refreshAccessToken();
        } catch (error) {
            redirectToLogin('Your session has expired. Please login again.');
            throw error;
        }

        response = await originalFetch(url, requestOptions);
        if (response.status === 401) {
            redirectToLogin('Your session has expired. Please login again.');
            throw new Error('Unauthenticated');
        }

        return response;
    };

    // Override fetch globally (existing behavior across pages)
    globalThis.fetch = smartFetch;

    function getInitials(name) {
        if (!name) return '--';
        const parts = String(name).trim().split(/\s+/).filter(Boolean);
        if (parts.length >= 2) {
            return (parts[0][0] + parts.at(-1)[0]).toUpperCase();
        }
        return parts[0].substring(0, 2).toUpperCase();
    }

    function initTooltips() {
        if (!globalThis.bootstrap?.Tooltip) {
            return;
        }
        Array.from(document.querySelectorAll('[data-bs-toggle="tooltip"]')).forEach(el => {
            globalThis.bootstrap.Tooltip.getOrCreateInstance(el);
        });
    }

    async function getProfile() {
        const res = await fetch(`${globalThis.BACKEND_URL}/api/users/profile`);
        if (!res.ok) {
            return null;
        }
        return res.json();
    }

    async function initNavbarUserMenu() {
        try {
            const profile = await getProfile();
            if (!profile) {
                return null;
            }

            const avatarEl = document.getElementById('userAvatarNav');
            const nameEl = document.getElementById('userNameDropdown');
            const wrapperEl = document.getElementById('navUserDropdownWrapper');

            if (avatarEl) avatarEl.textContent = getInitials(profile.name);
            if (nameEl) nameEl.textContent = profile.name || 'User';
            if (wrapperEl) wrapperEl.style.display = 'block';

            return profile;
        } catch {
            return null;
        }
    }

    async function requireAuthenticatedUser(message = 'Please login to continue.') {
        try {
            const profile = await getProfile();
            if (!profile) {
                redirectToLogin(message);
                return false;
            }
            return true;
        } catch {
            redirectToLogin(message);
            return false;
        }
    }

    function logout() {
        // Use originalFetch to avoid any refresh UX on logout.
        originalFetch(`${globalThis.BACKEND_URL}/api/auth/logout`, {
            method: 'POST',
            credentials: 'include'
        })
            .catch(() => { })
            .finally(() => {
                globalThis.location.href = LOGIN_URL;
            });
    }

    globalThis.BusApp = {
        BACKEND_URL: globalThis.BACKEND_URL,
        escapeHtml,
        showError,
        redirectToLogin,
        getInitials,
        initTooltips,
        initNavbarUserMenu,
        getProfile,
        requireAuthenticatedUser,
        logout,
        originalFetch
    };

    // Preserve existing usage in markup: href="javascript:logout()"
    globalThis.logout = logout;
})();
