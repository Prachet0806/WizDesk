/* Code both dashboards share. Load before leader-dashboard.js or member-dashboard.js,
   which define NOTIFICATIONS_KEY and updateYellowDots(). */
const API_BASE = '/api';

// Theme — single authority is WizDeskTheme (js/theme.js).
// body.dark-theme is kept in sync only so legacy component CSS still responds.
const ICON_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
const ICON_SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';

// XSS prevention: escape HTML special chars for safe interpolation
// NOTE: this is for HTML *text/attribute* context only. Never
// interpolate user data into inline JS strings (onclick="...").
function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;')
        .replace(/`/g, '&#x60;');
}
// Attribute-context escaping (quotes + angle brackets). Use for
// data-* attributes that carry user-controlled strings.
function escapeAttr(value) {
    return escapeHtml(value).replace(/\//g, '&#x2F;');
}
function syncThemeChrome() {
    const isDark = window.WizDeskTheme ? window.WizDeskTheme.isDark() : document.documentElement.getAttribute('data-theme') === 'dark';
    document.body.classList.toggle('dark-theme', isDark);
    try { localStorage.setItem('theme', isDark ? 'dark' : 'light'); } catch (e) {}
    const btn = document.getElementById('themeToggle');
    if (btn) btn.innerHTML = isDark ? ICON_SUN : ICON_MOON;
}
function setThemeIcon(isDark) {
    const btn = document.getElementById('themeToggle');
    if (btn) btn.innerHTML = isDark ? ICON_SUN : ICON_MOON;
}
function initTheme() {
    // theme.js auto-applies stored/system theme on load; just sync chrome
    syncThemeChrome();
    document.addEventListener('themechange', syncThemeChrome);
    if (window.WizDeskTheme) window.WizDeskTheme.onChange(syncThemeChrome);
}

function toggleTheme() {
    if (window.WizDeskTheme) { window.WizDeskTheme.toggle(); return; }
    const isDark = document.body.classList.toggle('dark-theme');
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    try { localStorage.setItem('theme', isDark ? 'dark' : 'light'); } catch (e) {}
    setThemeIcon(isDark);
}

initTheme();

// Sidebar collapse (desktop) / drawer (mobile) — persisted
function toggleSidebar() {
    const isMobile = window.matchMedia('(max-width: 1023px)').matches;
    if (isMobile) {
        document.body.classList.toggle('sidebar-open');
    } else {
        const collapsed = document.body.classList.toggle('sidebar-collapsed');
        try { localStorage.setItem('wizdesk-sidebar', collapsed ? 'collapsed' : 'open'); } catch (e) {}
    }
}
(function initSidebar() {
    try {
        if (localStorage.getItem('wizdesk-sidebar') === 'collapsed' && !window.matchMedia('(max-width: 1023px)').matches) {
            document.body.classList.add('sidebar-collapsed');
        }
    } catch (e) {}
    const scrim = document.createElement('div');
    scrim.className = 'sidebar-scrim';
    scrim.onclick = () => document.body.classList.remove('sidebar-open');
    document.body.appendChild(scrim);
})();

let currentUser = null;
let isInitialLoad = true;
let notifications = [];
const NOTIFICATION_ICONS = {request: 'user-check', transfer: 'repeat', assigned: 'clipboard-list', available: 'inbox'};

// Reload the account first: the join code in every team URL can change at any time.
async function refreshCurrentUser(role) {
    currentUser = await WizDeskAPI.initialize(role);
    document.getElementById('teamCodeDisplay').textContent = currentUser.team_code;
}

// Create notification container
const notifContainer = document.createElement('div');
notifContainer.className = 'notification-container';
document.body.appendChild(notifContainer);

// Utility functions
function showMessage(message, type = 'success') {
    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${type}`;
    messageDiv.textContent = message;
    document.body.appendChild(messageDiv);
    setTimeout(() => messageDiv.remove(), 4000);
}

function closeModal(modalId) {
    document.getElementById(modalId).style.display = 'none';
}

function showModal(modalId) {
    document.getElementById(modalId).style.display = 'flex';
}

function showConfirmModal(title, message, onConfirm) {
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmMessage').textContent = message;
    const proceedBtn = document.getElementById('confirmProceedBtn');

    // Clone button to remove old listeners
    const newBtn = proceedBtn.cloneNode(true);
    proceedBtn.parentNode.replaceChild(newBtn, proceedBtn);

    newBtn.onclick = () => {
        onConfirm();
        closeModal('confirmModal');
    };

    showModal('confirmModal');
}

function loadNotifications() {
    if (currentUser && currentUser.id) {
        notifications = JSON.parse(localStorage.getItem(NOTIFICATIONS_KEY + currentUser.id)) || [];
    }
}

function saveNotification(title, message, type) {
    const newNotif = {
        id: Date.now(),
        title,
        message,
        type,
        time: new Date().toISOString(),
        read: false
    };
    notifications.unshift(newNotif);
    if (notifications.length > 20) notifications = notifications.slice(0, 20);
    if (currentUser && currentUser.id) {
        localStorage.setItem(NOTIFICATIONS_KEY + currentUser.id, JSON.stringify(notifications));
    }
    updateNotifUI();
    updateYellowDots();
}

function updateNotifUI() {
    const list = document.getElementById('notifList');
    const badge = document.getElementById('notifBadge');
    const unreadCount = notifications.filter(n => !n.read).length;

    if (unreadCount > 0) {
        badge.textContent = unreadCount;
        badge.style.display = 'flex';
    } else {
        badge.style.display = 'none';
    }

    if (notifications.length === 0) {
        list.innerHTML = '<div class="notification-empty empty-notifs">No recent notifications</div>';
        return;
    }

    list.innerHTML = notifications.map(n => `
        <div class="notification-item notif-item ${n.read ? '' : 'unread'}" data-nid="${Number(n.id) || 0}" onclick="markAsReadFromEl(this)">
            <div class="notification-item-icon notif-item-icon">
                <i data-lucide="${NOTIFICATION_ICONS[n.type] || 'bell'}"></i>
            </div>
            <div class="notification-item-content notif-item-content">
                <div class="notification-item-title notif-item-title">${escapeHtml(n.title)}</div>
                <div class="notification-item-message notif-item-msg">${escapeHtml(n.message)}</div>
                <div class="notification-item-time notif-item-time">${formatNotifTime(n.time)}</div>
            </div>
        </div>
    `).join('');
    if (window.WizDeskIcons) window.WizDeskIcons.init();
}

function formatNotifTime(isoString) {
    const date = new Date(isoString);
    const now = new Date();
    const diffMs = now - date;
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffMins < 1440) return `${Math.floor(diffMins / 60)}h ago`;
    return date.toLocaleDateString();
}

function toggleNotifDropdown(event) {
    event.stopPropagation();
    const dropdown = document.getElementById('notifDropdown');
    const isOpen = dropdown.getAttribute('aria-hidden') === 'false';
    dropdown.setAttribute('aria-hidden', String(isOpen));
    // clear legacy inline-display state so V2 CSS controls visibility
    dropdown.style.display = '';
}

// close dropdown on outside click
document.addEventListener('click', function(e) {
    const dropdown = document.getElementById('notifDropdown');
    const bell = document.getElementById('notifBell');
    if (dropdown && bell && !dropdown.contains(e.target) && !bell.contains(e.target)) {
        dropdown.setAttribute('aria-hidden', 'true');
    }
});

function markAsRead(id) {
    const nid = Number(id);
    const notif = notifications.find(n => Number(n.id) === nid);
    if (notif) {
        notif.read = true;
        if (currentUser && currentUser.id) {
            localStorage.setItem(NOTIFICATIONS_KEY + currentUser.id, JSON.stringify(notifications));
        }
        updateNotifUI();
        updateYellowDots();
    }
}

function clearNotifications(event) {
    event.stopPropagation();
    notifications = [];
    if (currentUser && currentUser.id) {
        localStorage.setItem(NOTIFICATIONS_KEY + currentUser.id, JSON.stringify(notifications));
    }
    updateNotifUI();
    updateYellowDots();
}

function markAsReadFromEl(el) {
    markAsRead(el.dataset.nid);
}
