const STORAGE_KEYS = {
    SUBJECTS: "study_subjects",
    ASSIGNMENTS: "study_assignments",
    TIMETABLE: "study_timetable",
    NOTES: "study_notes",
    GOALS: "study_goals",
    PROFILE: "study_profile"
};

const AUTH_TOKEN_KEY = "study_ai_access_token";

const API_BASE_URL =
    window.location.protocol.startsWith("http") && window.location.port === "8000"
        ? ""
        : "http://127.0.0.1:8000";

function getStoredToken() {
    try {
        return sessionStorage.getItem(AUTH_TOKEN_KEY) || "";
    } catch {
        return "";
    }
}

function setStoredToken(token) {
    try {
        if (token) {
            sessionStorage.setItem(AUTH_TOKEN_KEY, token);
        } else {
            sessionStorage.removeItem(AUTH_TOKEN_KEY);
        }
    } catch (error) {
        console.warn("[SessionStorage Warning]", error);
    }
}

async function apiRequest(endpoint, options = {}) {
    const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
    const token = getStoredToken();
    const config = {
        method: options.method || "GET",
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(options.body && !isFormData ? { "Content-Type": "application/json" } : {}),
            ...(options.headers || {})
        },
        ...(options.body !== undefined
            ? { body: isFormData ? options.body : JSON.stringify(options.body) }
            : {})
    };

    let response;
    try {
        response = await fetch(`${API_BASE_URL}${endpoint}`, config);
    } catch (networkError) {
        throw new Error("Cannot connect to the Study AI backend server. Make sure FastAPI is running on port 8000.");
    }

    let payload = null;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }

    if (!response.ok) {
        let message = `Request failed (${response.status})`;
        if (payload && payload.detail) {
            if (typeof payload.detail === "string") {
                message = payload.detail;
            } else if (Array.isArray(payload.detail) && payload.detail.length) {
                message = payload.detail.map(err => err.msg || "Invalid input").join("; ");
            }
        }
        if (response.status === 401 && !options.skipAuthRedirect) {
            handleUnauthorizedSession(message);
        }
        const error = new Error(message);
        error.status = response.status;
        throw error;
    }

    return payload;
}

let currentUser = null;
let subjects = [];
let assignments = [];
let timetable = [];
let notes = [];
let goals = [];
let profile = {
    name: "Student",
    email: "",
    course: "",
    college: ""
};

let currentAssignmentFilter = "all";
let editingSubjectId = null;
let editingSessionId = null;
let editingAssignmentId = null;
let editingNoteId = null;
let editingGoalId = null;

function escapeHTML(value) {
    if (value === null || value === undefined) return "";
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function generateId(prefix = "id") {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
}

function formatDisplayDate(dateString) {
    if (!dateString) return "";
    try {
        const parts = dateString.split("-");
        if (parts.length === 3) {
            const year = parseInt(parts[0], 10);
            const month = parseInt(parts[1], 10) - 1;
            const day = parseInt(parts[2], 10);
            const d = new Date(year, month, day);
            return d.toLocaleDateString("en-US", {
                weekday: "short",
                month: "short",
                day: "numeric",
                year: "numeric"
            });
        }
        const d = new Date(dateString);
        return isNaN(d.getTime()) ? dateString : d.toLocaleDateString("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric",
            year: "numeric"
        });
    } catch {
        return dateString;
    }
}

function normalizeTime(timeString) {
    if (!timeString) return "12:00";
    const parts = timeString.split(":");
    if (parts.length !== 2) return timeString;
    let hours = parseInt(parts[0], 10);
    let minutes = parseInt(parts[1], 10);
    if (isNaN(hours)) hours = 12;
    if (isNaN(minutes)) minutes = 0;
    const paddedH = hours < 10 ? `0${hours}` : `${hours}`;
    const paddedM = minutes < 10 ? `0${minutes}` : `${minutes}`;
    return `${paddedH}:${paddedM}`;
}

function uiIcon(name, size = 15) {
    const attrs = `class="ui-svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
    const icons = {
        book: `<svg ${attrs}><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>`,
        calendar: `<svg ${attrs}><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>`,
        check: `<svg ${attrs}><polyline points="20 6 9 17 4 12"/></svg>`,
        checkCircle: `<svg ${attrs}><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`,
        note: `<svg ${attrs}><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg>`,
        target: `<svg ${attrs}><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/></svg>`,
        paperclip: `<svg ${attrs}><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`,
        alert: `<svg ${attrs}><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`,
        info: `<svg ${attrs}><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,
        award: `<svg ${attrs}><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>`,
        refresh: `<svg ${attrs}><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>`,
        undo: `<svg ${attrs}><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>`
    };
    return icons[name] || icons.info;
}

function showToast(message, type = "info") {
    const container = document.getElementById("toast-container");
    if (!container) return;

    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;

    let iconSvg = uiIcon("info", 16);
    if (type === "success") iconSvg = uiIcon("checkCircle", 16);
    if (type === "error") iconSvg = uiIcon("alert", 16);

    toast.innerHTML = `
        <span class="toast-icon">${iconSvg}</span>
        <span class="toast-text">${escapeHTML(message)}</span>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = "0";
        toast.style.transform = "translateX(20px)";
        setTimeout(() => toast.remove(), 250);
    }, 3200);
}

let pendingConfirmAction = null;

function showConfirmModal({ title = "Confirm Action", message = "Are you sure?", icon = "alert", confirmText = "Yes, Delete", onConfirm }) {
    const modal = document.getElementById("confirm-modal");
    if (!modal) {
        if (confirm(message) && typeof onConfirm === "function") {
            onConfirm();
        }
        return;
    }

    const iconKeyMap = {
        "📚": "book",
        "📅": "calendar",
        "📝": "check",
        "📒": "note",
        "🤖": "info",
        "🚀": "target",
        "⚠️": "alert"
    };
    const iconEl = document.getElementById("modal-icon");
    if (iconEl) {
        const resolvedKey = iconKeyMap[icon] || (typeof icon === "string" && /^[a-zA-Z]+$/.test(icon) ? icon : "alert");
        iconEl.innerHTML = uiIcon(resolvedKey, 22);
    }
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-message").textContent = message;
    document.getElementById("modal-confirm-btn").textContent = confirmText;

    pendingConfirmAction = onConfirm;
    modal.classList.add("active");
    modal.setAttribute("aria-hidden", "false");
}

function closeConfirmModal() {
    const modal = document.getElementById("confirm-modal");
    if (modal) {
        modal.classList.remove("active");
        modal.setAttribute("aria-hidden", "true");
    }
    pendingConfirmAction = null;
}

const modalConfirmBtn = document.getElementById("modal-confirm-btn");
const modalCancelBtn = document.getElementById("modal-cancel-btn");
const confirmModal = document.getElementById("confirm-modal");

if (modalConfirmBtn) {
    modalConfirmBtn.addEventListener("click", () => {
        if (typeof pendingConfirmAction === "function") {
            pendingConfirmAction();
        }
        closeConfirmModal();
    });
}

if (modalCancelBtn) {
    modalCancelBtn.addEventListener("click", closeConfirmModal);
}

if (confirmModal) {
    confirmModal.addEventListener("click", (e) => {
        if (e.target === confirmModal) closeConfirmModal();
    });
}

const navLinks = document.querySelectorAll(".nav-link[data-page]");
const pages = document.querySelectorAll(".page");
const pageHeading = document.getElementById("page-heading");
const sidebar = document.getElementById("sidebar");
const sidebarOverlay = document.getElementById("sidebar-overlay");
const mobileMenuBtn = document.getElementById("mobile-menu-btn");
const mobileCloseBtn = document.getElementById("mobile-sidebar-close");

const pageTitles = {
    dashboard: "Dashboard",
    subjects: "My Subjects",
    timetable: "My Timetable",
    assignments: "Assignments & Tasks",
    notes: "My Study Notes",
    quiz: "Quiz & Tests",
    assistant: "AI Study Assistant",
    goals: "My Academic Goals",
    profile: "Student Profile"
};

function openPage(pageName) {
    if (!pageName) return;
    const targetEl = document.getElementById(pageName);
    if (!targetEl || !targetEl.classList.contains("page")) return;

    pages.forEach(page => {
        const isActive = page.id === pageName;
        page.classList.toggle("active", isActive);
    });

    navLinks.forEach(link => {
        const isMatch = link.dataset.page === pageName;
        link.classList.toggle("active", isMatch);
    });

    if (pageHeading) {
        pageHeading.textContent = pageTitles[pageName] || "Dashboard";
    }

    closeMobileSidebar();

    if (pageName === "dashboard") renderDashboard();
    if (pageName === "subjects") renderSubjects();
    if (pageName === "timetable") renderTimetable();
    if (pageName === "assignments") renderAssignments();
    if (pageName === "notes") renderNotes();
    if (pageName === "goals") renderGoals();
    if (pageName === "profile") renderProfile();

    window.scrollTo({ top: 0, behavior: "smooth" });
}

function openMobileSidebar() {
    if (sidebar) sidebar.classList.add("open");
    if (sidebarOverlay) sidebarOverlay.classList.add("active");
    if (mobileMenuBtn) mobileMenuBtn.setAttribute("aria-expanded", "true");
}

function closeMobileSidebar() {
    if (sidebar) sidebar.classList.remove("open");
    if (sidebarOverlay) sidebarOverlay.classList.remove("active");
    if (mobileMenuBtn) mobileMenuBtn.setAttribute("aria-expanded", "false");
}

document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        closeMobileSidebar();
        closeConfirmModal();
    }
});

navLinks.forEach(link => {
    link.addEventListener("click", event => {
        event.preventDefault();
        const targetPage = link.dataset.page;
        openPage(targetPage);
        history.replaceState(null, "", `#${targetPage}`);
    });
});

document.querySelectorAll("[data-go]").forEach(button => {
    button.addEventListener("click", (e) => {
        e.preventDefault();
        const targetPage = button.dataset.go;
        openPage(targetPage);
        history.replaceState(null, "", `#${targetPage}`);
    });
});

if (mobileMenuBtn) {
    mobileMenuBtn.addEventListener("click", openMobileSidebar);
}

if (mobileCloseBtn) {
    mobileCloseBtn.addEventListener("click", closeMobileSidebar);
}

if (sidebarOverlay) {
    sidebarOverlay.addEventListener("click", closeMobileSidebar);
}

function updateSidebarBadges() {
    const badgeSubjects = document.getElementById("badge-subjects");
    const badgeTimetable = document.getElementById("badge-timetable");
    const badgeAssignments = document.getElementById("badge-assignments");

    if (badgeSubjects) badgeSubjects.textContent = subjects.length;
    if (badgeTimetable) badgeTimetable.textContent = timetable.length;
    if (badgeAssignments) {
        const pendingCount = assignments.filter(a => !a.completed).length;
        badgeAssignments.textContent = pendingCount;
    }
}

function updateSubjectDatalists() {
    const timetableDatalist = document.getElementById("subject-datalist");
    const assignmentDatalist = document.getElementById("assignment-subject-datalist");

    const optionsHTML = subjects.map(s => `<option value="${escapeHTML(s.name)}"></option>`).join("");

    if (timetableDatalist) timetableDatalist.innerHTML = optionsHTML;
    if (assignmentDatalist) assignmentDatalist.innerHTML = optionsHTML;
}

function resetSubjectEditMode() {
    editingSubjectId = null;
    const input = document.getElementById("subject-name");
    const submitBtn = document.getElementById("add-subject-btn");
    const cancelBtn = document.getElementById("cancel-subject-edit");
    if (input) input.value = "";
    if (submitBtn) submitBtn.textContent = "+ Add Subject";
    if (cancelBtn) cancelBtn.classList.add("hidden");
}

function renderSubjects() {
    const container = document.getElementById("all-subjects");
    const countTag = document.getElementById("subjects-count-tag");
    if (!container) return;

    if (countTag) {
        countTag.textContent = `${subjects.length} ${subjects.length === 1 ? "Subject" : "Subjects"}`;
    }

    if (!subjects.length) {
        container.innerHTML = `<p class="empty-message">No subjects added yet. Add your first subject above!</p>`;
        updateSidebarBadges();
        updateSubjectDatalists();
        return;
    }

    container.innerHTML = subjects.map(subject => {
        const subjectName = subject.name || "";
        const subjectTasks = assignments.filter(a => a.subject && a.subject.toLowerCase() === subjectName.toLowerCase());
        const completedTasks = subjectTasks.filter(a => a.completed).length;
        const subjectSessions = timetable.filter(t => t.subject && t.subject.toLowerCase() === subjectName.toLowerCase()).length;

        return `
            <div class="subject-card">
                <div class="subject-card-header">
                    <h3 class="inline-icon-text">${uiIcon("book", 16)}<span>${escapeHTML(subjectName)}</span></h3>
                </div>
                <p>Track your assignments, lecture sessions, and notes for this subject.</p>
                <div class="subject-card-footer">
                    <span class="subject-meta-pill">
                        ${subjectTasks.length} ${subjectTasks.length === 1 ? "Task" : "Tasks"} (${completedTasks} done) • ${subjectSessions} Sessions
                    </span>
                    <div class="task-actions">
                        <button type="button" class="edit-btn" data-edit-subject="${subject.id}" title="Edit Subject">
                            Edit
                        </button>
                        <button type="button" class="delete-btn" data-delete-subject="${subject.id}" title="Remove Subject">
                            Delete
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join("");

    updateSidebarBadges();
    updateSubjectDatalists();
}

const subjectForm = document.getElementById("subject-form");
const cancelSubjectEditBtn = document.getElementById("cancel-subject-edit");
if (cancelSubjectEditBtn) {
    cancelSubjectEditBtn.addEventListener("click", resetSubjectEditMode);
}

if (subjectForm) {
    subjectForm.addEventListener("submit", async event => {
        event.preventDefault();
        const input = document.getElementById("subject-name");
        const submitBtn = document.getElementById("add-subject-btn");
        if (!input) return;

        const name = input.value.trim();
        if (!name) return;

        const exists = subjects.some(
            s => s.name.toLowerCase() === name.toLowerCase() && s.id !== editingSubjectId
        );
        if (exists) {
            showToast("This subject is already in your list!", "error");
            return;
        }

        if (submitBtn) submitBtn.disabled = true;
        try {
            if (editingSubjectId !== null) {
                const updated = await apiRequest(`/api/subjects/${editingSubjectId}`, {
                    method: "PUT",
                    body: { name }
                });
                subjects = subjects.map(s => (s.id === editingSubjectId ? updated : s));
                resetSubjectEditMode();
                renderSubjects();
                renderDashboard();
                showToast(`Subject "${updated.name}" updated!`, "success");
            } else {
                const created = await apiRequest("/api/subjects", {
                    method: "POST",
                    body: { name }
                });
                subjects.push(created);
                input.value = "";
                renderSubjects();
                renderDashboard();
                showToast(`Subject "${created.name}" added successfully!`, "success");
            }
        } catch (error) {
            showToast(error.message, "error");
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });
}

const allSubjectsContainer = document.getElementById("all-subjects");
if (allSubjectsContainer) {
    allSubjectsContainer.addEventListener("click", event => {
        const editBtn = event.target.closest("[data-edit-subject]");
        if (editBtn) {
            const subjectId = Number(editBtn.dataset.editSubject);
            const subject = subjects.find(s => s.id === subjectId);
            if (!subject) return;

            editingSubjectId = subjectId;
            const input = document.getElementById("subject-name");
            const submitBtn = document.getElementById("add-subject-btn");
            const cancelBtn = document.getElementById("cancel-subject-edit");
            if (input) {
                input.value = subject.name;
                input.focus();
            }
            if (submitBtn) submitBtn.textContent = "Update Subject";
            if (cancelBtn) cancelBtn.classList.remove("hidden");
            subjectForm?.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
        }

        const button = event.target.closest("[data-delete-subject]");
        if (!button) return;

        const subjectId = Number(button.dataset.deleteSubject);
        const subject = subjects.find(s => s.id === subjectId);
        if (!subject) return;

        showConfirmModal({
            title: "Delete Subject",
            message: `Are you sure you want to delete "${subject.name}"?`,
            icon: "📚",
            confirmText: "Delete Subject",
            onConfirm: async () => {
                try {
                    await apiRequest(`/api/subjects/${subjectId}`, { method: "DELETE" });
                    subjects = subjects.filter(s => s.id !== subjectId);
                    if (editingSubjectId === subjectId) resetSubjectEditMode();
                    renderSubjects();
                    renderDashboard();
                    showToast(`Subject "${subject.name}" removed.`, "info");
                } catch (error) {
                    showToast(error.message, "error");
                }
            }
        });
    });
}

function sortTimetableChronologically() {
    timetable.sort((a, b) => {
        const dateA = a.date || "";
        const dateB = b.date || "";
        if (dateA !== dateB) {
            return dateA.localeCompare(dateB);
        }

        // Convert 12-hour time to total minutes for chronological comparison
        const getMinutes = (item) => {
            if (!item.time) return 0;
            const parts = item.time.split(":");
            let h = parseInt(parts[0], 10) || 12;
            let m = parseInt(parts[1], 10) || 0;
            const period = (item.period || "AM").toUpperCase();
            if (period === "PM" && h < 12) h += 12;
            if (period === "AM" && h === 12) h = 0;
            return h * 60 + m;
        };

        return getMinutes(a) - getMinutes(b);
    });
}

function resetTimetableEditMode() {
    editingSessionId = null;
    const form = document.getElementById("timetable-form");
    const periodInput = document.getElementById("session-period");
    const submitBtn = document.getElementById("add-session-btn");
    const cancelBtn = document.getElementById("cancel-session-edit");
    if (form) form.reset();
    if (periodInput) periodInput.value = "PM";
    if (submitBtn) submitBtn.innerHTML = "<span>+ Add Study Session</span>";
    if (cancelBtn) cancelBtn.classList.add("hidden");
}

function renderTimetable() {
    const container = document.getElementById("timetable-list");
    const countTag = document.getElementById("sessions-count-tag");
    if (!container) return;

    sortTimetableChronologically();

    if (countTag) {
        countTag.textContent = `${timetable.length} ${timetable.length === 1 ? "Session" : "Sessions"}`;
    }

    if (!timetable.length) {
        container.innerHTML = `<p class="empty-message">No study sessions scheduled. Use the form above to plan your study routine!</p>`;
        updateSidebarBadges();
        return;
    }

    container.innerHTML = timetable.map(session => {
        const normalizedTime = normalizeTime(session.time);
        const period = (session.period || "AM").toUpperCase();
        const formattedDate = formatDisplayDate(session.date);

        return `
            <div class="timetable-card-item">
                <div class="session-left-meta">
                    <div class="session-time-block">
                        <span class="session-time-val">${escapeHTML(normalizedTime)}</span>
                        <span class="session-period-val">${escapeHTML(period)}</span>
                    </div>

                    <div class="session-details">
                        <span class="session-subject-badge">${uiIcon("book", 12)}<span>${escapeHTML(session.subject)}</span></span>
                        <span class="session-topic-title">${escapeHTML(session.topic)}</span>
                        <span class="session-date-string inline-icon-text">${uiIcon("calendar", 13)}<span>${escapeHTML(formattedDate)}</span></span>
                    </div>
                </div>

                <div class="task-actions">
                    <button type="button" class="edit-btn" data-edit-session="${session.id}" title="Edit this session">
                        Edit
                    </button>
                    <button type="button" class="delete-btn" data-delete-session="${session.id}" title="Delete this session">
                        Delete
                    </button>
                </div>
            </div>
        `;
    }).join("");

    updateSidebarBadges();
}

const timetableForm = document.getElementById("timetable-form");
const cancelSessionEditBtn = document.getElementById("cancel-session-edit");
if (cancelSessionEditBtn) {
    cancelSessionEditBtn.addEventListener("click", resetTimetableEditMode);
}

if (timetableForm) {
    timetableForm.addEventListener("submit", async event => {
        event.preventDefault();

        const subjectInput = document.getElementById("session-subject");
        const topicInput = document.getElementById("session-topic");
        const dateInput = document.getElementById("session-date");
        const timeInput = document.getElementById("session-time");
        const periodInput = document.getElementById("session-period");
        const submitBtn = document.getElementById("add-session-btn");

        if (!subjectInput || !topicInput || !dateInput || !timeInput || !periodInput) {
            console.error("Timetable form elements missing from DOM!");
            showToast("Form error: Required elements missing.", "error");
            return;
        }

        const subject = subjectInput.value.trim();
        const topic = topicInput.value.trim();
        const date = dateInput.value;
        const timeRaw = timeInput.value.trim();
        const period = periodInput.value === "AM" ? "AM" : "PM";

        if (!subject) {
            showToast("Please enter a subject name.", "error");
            subjectInput.focus();
            return;
        }
        if (!topic) {
            showToast("Please enter a study topic.", "error");
            topicInput.focus();
            return;
        }
        if (!date) {
            showToast("Please pick a valid session date.", "error");
            dateInput.focus();
            return;
        }
        if (!timeRaw) {
            showToast("Please enter a time in HH:MM format (e.g. 07:30).", "error");
            timeInput.focus();
            return;
        }

        const timePattern = /^(0?[1-9]|1[0-2]):[0-5][0-9]$/;
        if (!timePattern.test(timeRaw)) {
            showToast("Invalid time format! Use HH:MM between 01:00 and 12:59.", "error");
            timeInput.focus();
            return;
        }

        const formattedTime = normalizeTime(timeRaw);
        const payload = { subject, topic, date, time: formattedTime, period };

        if (submitBtn) submitBtn.disabled = true;
        try {
            if (editingSessionId !== null) {
                const updated = await apiRequest(`/api/timetable/${editingSessionId}`, {
                    method: "PUT",
                    body: payload
                });
                timetable = timetable.map(item => (item.id === editingSessionId ? updated : item));
                resetTimetableEditMode();
                showToast("Study session updated successfully!", "success");
            } else {
                const created = await apiRequest("/api/timetable", {
                    method: "POST",
                    body: payload
                });
                timetable.push(created);
                timetableForm.reset();
                if (periodInput) periodInput.value = "PM";
                showToast("Study session scheduled successfully!", "success");
            }

            // Refresh subjects in case backend auto-registered a new subject
            subjects = await apiRequest("/api/subjects");
            renderSubjects();
            renderTimetable();
            renderDashboard();
        } catch (error) {
            showToast(error.message, "error");
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });
}

const timetableListContainer = document.getElementById("timetable-list");
if (timetableListContainer) {
    timetableListContainer.addEventListener("click", event => {
        const editBtn = event.target.closest("[data-edit-session]");
        if (editBtn) {
            const sessionId = Number(editBtn.dataset.editSession);
            const session = timetable.find(s => s.id === sessionId);
            if (!session) return;

            editingSessionId = sessionId;
            document.getElementById("session-subject").value = session.subject;
            document.getElementById("session-topic").value = session.topic;
            document.getElementById("session-date").value = session.date;
            document.getElementById("session-time").value = normalizeTime(session.time);
            document.getElementById("session-period").value = (session.period || "PM").toUpperCase();
            const submitBtn = document.getElementById("add-session-btn");
            const cancelBtn = document.getElementById("cancel-session-edit");
            if (submitBtn) submitBtn.innerHTML = "<span>Update Study Session</span>";
            if (cancelBtn) cancelBtn.classList.remove("hidden");
            timetableForm?.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
        }

        const button = event.target.closest("[data-delete-session]");
        if (!button) return;

        const sessionId = Number(button.dataset.deleteSession);
        const session = timetable.find(s => s.id === sessionId);
        if (!session) return;

        showConfirmModal({
            title: "Delete Study Session",
            message: `Remove session for "${session.subject}: ${session.topic}"?`,
            icon: "📅",
            confirmText: "Delete Session",
            onConfirm: async () => {
                try {
                    await apiRequest(`/api/timetable/${sessionId}`, { method: "DELETE" });
                    timetable = timetable.filter(s => s.id !== sessionId);
                    if (editingSessionId === sessionId) resetTimetableEditMode();
                    renderTimetable();
                    renderSubjects();
                    renderDashboard();
                    showToast("Session deleted.", "info");
                } catch (error) {
                    showToast(error.message, "error");
                }
            }
        });
    });
}

function resetAssignmentEditMode() {
    editingAssignmentId = null;
    const form = document.getElementById("assignment-form");
    const submitBtn = document.getElementById("add-assignment-btn");
    const cancelBtn = document.getElementById("cancel-assignment-edit");
    if (form) form.reset();
    if (submitBtn) submitBtn.textContent = "+ Add Assignment";
    if (cancelBtn) cancelBtn.classList.add("hidden");
}

function renderAssignments() {
    const container = document.getElementById("assignment-list");
    if (!container) return;

    let filtered = assignments;
    if (currentAssignmentFilter === "pending") {
        filtered = assignments.filter(a => !a.completed);
    } else if (currentAssignmentFilter === "completed") {
        filtered = assignments.filter(a => a.completed);
    }

    if (!filtered.length) {
        let msg = "No assignments yet. Add your first task above!";
        if (currentAssignmentFilter === "pending") msg = "No pending assignments. All caught up!";
        if (currentAssignmentFilter === "completed") msg = "No completed assignments yet.";
        container.innerHTML = `<p class="empty-message">${msg}</p>`;
        updateSidebarBadges();
        return;
    }

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

    container.innerHTML = filtered.map(item => {
        const formattedDate = formatDisplayDate(item.date);
        const isOverdue = !item.completed && item.date && item.date < todayStr;

        const statusBadge = item.completed
            ? `<span class="status-pill completed">Completed</span>`
            : isOverdue
                ? `<span class="status-pill overdue">Overdue</span>`
                : `<span class="status-pill pending">Pending</span>`;

        return `
            <div class="task-item ${item.completed ? "is-completed" : ""}">
                <div>
                    <strong>
                        ${escapeHTML(item.title)}
                        ${statusBadge}
                    </strong>
                    <small class="inline-icon-text">${uiIcon("book", 12)}<span>${escapeHTML(item.subject)} • Due: ${escapeHTML(formattedDate)}</span></small>
                </div>

                <div class="task-actions">
                    <button type="button" class="complete-btn" data-complete-assignment="${item.id}" title="Toggle status">
                        ${item.completed ? `${uiIcon("undo", 12)}<span>Undo</span>` : `${uiIcon("check", 12)}<span>Complete</span>`}
                    </button>
                    <button type="button" class="edit-btn" data-edit-assignment="${item.id}" title="Edit task">
                        Edit
                    </button>
                    <button type="button" class="delete-btn" data-delete-assignment="${item.id}" title="Delete task">
                        Delete
                    </button>
                </div>
            </div>
        `;
    }).join("");

    updateSidebarBadges();
}

const assignmentForm = document.getElementById("assignment-form");
const cancelAssignmentEditBtn = document.getElementById("cancel-assignment-edit");
if (cancelAssignmentEditBtn) {
    cancelAssignmentEditBtn.addEventListener("click", resetAssignmentEditMode);
}

if (assignmentForm) {
    assignmentForm.addEventListener("submit", async event => {
        event.preventDefault();

        const titleInput = document.getElementById("assignment-title");
        const subjectInput = document.getElementById("assignment-subject");
        const dateInput = document.getElementById("assignment-date");
        const submitBtn = document.getElementById("add-assignment-btn");

        if (!titleInput || !subjectInput || !dateInput) return;

        const title = titleInput.value.trim();
        const subject = subjectInput.value.trim();
        const date = dateInput.value;

        if (!title || !subject || !date) {
            showToast("Please fill in all assignment fields.", "error");
            return;
        }

        if (submitBtn) submitBtn.disabled = true;
        try {
            if (editingAssignmentId !== null) {
                const updated = await apiRequest(`/api/assignments/${editingAssignmentId}`, {
                    method: "PUT",
                    body: { title, subject, date }
                });
                assignments = assignments.map(a => (a.id === editingAssignmentId ? updated : a));
                resetAssignmentEditMode();
                showToast("Assignment updated successfully!", "success");
            } else {
                const created = await apiRequest("/api/assignments", {
                    method: "POST",
                    body: { title, subject, date, completed: false }
                });
                assignments.unshift(created);
                assignmentForm.reset();
                showToast("Assignment added successfully!", "success");
            }

            subjects = await apiRequest("/api/subjects");
            renderSubjects();
            renderAssignments();
            renderDashboard();
        } catch (error) {
            showToast(error.message, "error");
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });
}

const filterButtons = document.querySelectorAll("#assignment-filters .filter-chip");
filterButtons.forEach(btn => {
    btn.addEventListener("click", () => {
        filterButtons.forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        currentAssignmentFilter = btn.dataset.filter;
        renderAssignments();
    });
});

const assignmentListContainer = document.getElementById("assignment-list");
if (assignmentListContainer) {
    assignmentListContainer.addEventListener("click", async event => {
        const completeBtn = event.target.closest("[data-complete-assignment]");
        const editBtn = event.target.closest("[data-edit-assignment]");
        const deleteBtn = event.target.closest("[data-delete-assignment]");

        if (completeBtn) {
            const assignmentId = Number(completeBtn.dataset.completeAssignment);
            const item = assignments.find(a => a.id === assignmentId);
            if (!item) return;

            completeBtn.disabled = true;
            try {
                const updated = await apiRequest(`/api/assignments/${assignmentId}`, {
                    method: "PATCH",
                    body: { completed: !item.completed }
                });
                assignments = assignments.map(a => (a.id === assignmentId ? updated : a));
                renderAssignments();
                renderSubjects();
                renderDashboard();

                if (updated.completed) {
                    showToast("Task marked as completed.", "success");
                } else {
                    showToast("Task moved back to pending.", "info");
                }
            } catch (error) {
                showToast(error.message, "error");
            } finally {
                completeBtn.disabled = false;
            }
            return;
        }

        if (editBtn) {
            const assignmentId = Number(editBtn.dataset.editAssignment);
            const item = assignments.find(a => a.id === assignmentId);
            if (!item) return;

            editingAssignmentId = assignmentId;
            document.getElementById("assignment-title").value = item.title;
            document.getElementById("assignment-subject").value = item.subject;
            document.getElementById("assignment-date").value = item.date;
            const submitBtn = document.getElementById("add-assignment-btn");
            const cancelBtn = document.getElementById("cancel-assignment-edit");
            if (submitBtn) submitBtn.textContent = "Update Assignment";
            if (cancelBtn) cancelBtn.classList.remove("hidden");
            assignmentForm?.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
        }

        if (deleteBtn) {
            const assignmentId = Number(deleteBtn.dataset.deleteAssignment);
            const item = assignments.find(a => a.id === assignmentId);
            if (!item) return;

            showConfirmModal({
                title: "Delete Assignment",
                message: `Delete assignment "${item.title}"?`,
                icon: "📝",
                confirmText: "Delete Task",
                onConfirm: async () => {
                    try {
                        await apiRequest(`/api/assignments/${assignmentId}`, { method: "DELETE" });
                        assignments = assignments.filter(a => a.id !== assignmentId);
                        if (editingAssignmentId === assignmentId) resetAssignmentEditMode();
                        renderAssignments();
                        renderSubjects();
                        renderDashboard();
                        showToast("Assignment removed.", "info");
                    } catch (error) {
                        showToast(error.message, "error");
                    }
                }
            });
        }
    });
}

function resetNoteEditMode() {
    editingNoteId = null;
    const form = document.getElementById("note-form");
    const submitBtn = document.getElementById("save-note-btn");
    const cancelBtn = document.getElementById("cancel-note-edit");
    if (form) form.reset();
    if (submitBtn) submitBtn.textContent = "Save Note";
    if (cancelBtn) cancelBtn.classList.add("hidden");
}

function renderNotes() {
    const container = document.getElementById("notes-list");
    const countTag = document.getElementById("notes-count-tag");
    if (!container) return;

    if (countTag) {
        countTag.textContent = `${notes.length} ${notes.length === 1 ? "Note" : "Notes"}`;
    }

    if (!notes.length) {
        container.innerHTML = `<p class="empty-message">No notes saved yet. Start writing your notes above!</p>`;
        return;
    }

    container.innerHTML = notes.map(note => `
        <div class="note-card">
            <div>
                <div class="note-card-header">
                    <h3 class="inline-icon-text">${uiIcon("note", 15)}<span>${escapeHTML(note.title)}</span></h3>
                    <span class="note-date">${escapeHTML(note.date || "")}</span>
                </div>
                <div class="note-card-content">
                    ${escapeHTML(note.content).replace(/\n/g, "<br>")}
                </div>
            </div>

            <div class="note-card-footer">
                <div class="task-actions">
                    <button type="button" class="edit-btn" data-edit-note="${note.id}" title="Edit note">
                        Edit
                    </button>
                    <button type="button" class="delete-btn" data-delete-note="${note.id}" title="Delete note">
                        Delete Note
                    </button>
                </div>
            </div>
        </div>
    `).join("");
}

const noteForm = document.getElementById("note-form");
const cancelNoteEditBtn = document.getElementById("cancel-note-edit");
if (cancelNoteEditBtn) {
    cancelNoteEditBtn.addEventListener("click", resetNoteEditMode);
}

if (noteForm) {
    noteForm.addEventListener("submit", async event => {
        event.preventDefault();

        const titleInput = document.getElementById("note-title");
        const contentInput = document.getElementById("note-content");
        const submitBtn = document.getElementById("save-note-btn");

        if (!titleInput || !contentInput) return;

        const title = titleInput.value.trim();
        const content = contentInput.value.trim();

        if (!title || !content) {
            showToast("Please provide both a title and note content.", "error");
            return;
        }

        if (submitBtn) submitBtn.disabled = true;
        try {
            if (editingNoteId !== null) {
                const updated = await apiRequest(`/api/notes/${editingNoteId}`, {
                    method: "PUT",
                    body: { title, content }
                });
                notes = notes.map(n => (n.id === editingNoteId ? updated : n));
                resetNoteEditMode();
                renderNotes();
                showToast("Study note updated successfully!", "success");
            } else {
                const now = new Date();
                const dateStr = now.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
                const created = await apiRequest("/api/notes", {
                    method: "POST",
                    body: { title, content, date: dateStr }
                });
                notes.unshift(created);
                noteForm.reset();
                renderNotes();
                showToast("Study note saved successfully!", "success");
            }
        } catch (error) {
            showToast(error.message, "error");
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });
}

const notesListContainer = document.getElementById("notes-list");
if (notesListContainer) {
    notesListContainer.addEventListener("click", event => {
        const editBtn = event.target.closest("[data-edit-note]");
        if (editBtn) {
            const noteId = Number(editBtn.dataset.editNote);
            const note = notes.find(n => n.id === noteId);
            if (!note) return;

            editingNoteId = noteId;
            document.getElementById("note-title").value = note.title;
            document.getElementById("note-content").value = note.content;
            const submitBtn = document.getElementById("save-note-btn");
            const cancelBtn = document.getElementById("cancel-note-edit");
            if (submitBtn) submitBtn.textContent = "Update Note";
            if (cancelBtn) cancelBtn.classList.remove("hidden");
            noteForm?.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
        }

        const deleteBtn = event.target.closest("[data-delete-note]");
        if (!deleteBtn) return;

        const noteId = Number(deleteBtn.dataset.deleteNote);
        const note = notes.find(n => n.id === noteId);
        if (!note) return;

        showConfirmModal({
            title: "Delete Note",
            message: `Are you sure you want to delete "${note.title}"?`,
            icon: "📒",
            confirmText: "Delete Note",
            onConfirm: async () => {
                try {
                    await apiRequest(`/api/notes/${noteId}`, { method: "DELETE" });
                    notes = notes.filter(n => n.id !== noteId);
                    if (editingNoteId === noteId) resetNoteEditMode();
                    renderNotes();
                    showToast("Note deleted.", "info");
                } catch (error) {
                    showToast(error.message, "error");
                }
            }
        });
    });
}

const quizQuestions = [
    {
        question: "What does HTML stand for in web development?",
        options: [
            "HyperText Markup Language",
            "HighText Machine Language",
            "HyperTool Multi Language",
            "Home Text Markup Language"
        ],
        answer: 0,
        explanation: "HTML stands for HyperText Markup Language, the standard markup language used to structure web pages."
    },
    {
        question: "Which CSS property is used to create space INSIDE an element's border?",
        options: [
            "margin",
            "padding",
            "border-spacing",
            "gap"
        ],
        answer: 1,
        explanation: "Padding creates space inside an element between its content and border. Margin creates space outside."
    },
    {
        question: "What is the time complexity of searching in a Balanced Binary Search Tree (AVL/Red-Black)?",
        options: [
            "O(1)",
            "O(n)",
            "O(log n)",
            "O(n log n)"
        ],
        answer: 2,
        explanation: "Balanced BSTs guarantee a height of O(log n), meaning lookup, insertion, and deletion run in O(log n) time."
    },
    {
        question: "What is the primary purpose of SQL (Structured Query Language)?",
        options: [
            "Relational Database Querying & Management",
            "Front-End Vector Graphics Animation",
            "Compiling Machine Instructions",
            "Managing Operating System Thread Scheduling"
        ],
        answer: 0,
        explanation: "SQL is the standard language for managing, querying, and updating relational databases like MySQL and PostgreSQL."
    },
    {
        question: "Which Python data structure is mutable and defined with square brackets `[]`?",
        options: [
            "Tuple",
            "Set",
            "Dictionary",
            "List"
        ],
        answer: 3,
        explanation: "A List in Python is an ordered, mutable sequence defined using square brackets: [1, 2, 3]."
    }
];

let currentQuestion = 0;
let quizScore = 0;
let quizAnswerLocked = false;

const quizArea = document.getElementById("quiz-area");

function startQuiz() {
    currentQuestion = 0;
    quizScore = 0;
    quizAnswerLocked = false;
    renderQuizQuestion();
}

function renderQuizQuestion() {
    if (!quizArea) return;
    quizAnswerLocked = false;

    const q = quizQuestions[currentQuestion];
    const progressPercent = Math.round(((currentQuestion) / quizQuestions.length) * 100);

    quizArea.innerHTML = `
        <div class="quiz-progress-bar-wrap">
            <div class="quiz-step-header">
                <span>Question ${currentQuestion + 1} of ${quizQuestions.length}</span>
                <span>${progressPercent}% Complete</span>
            </div>
            <div class="progress-bar-track">
                <div class="progress-bar-fill" style="width: ${progressPercent}%;"></div>
            </div>
        </div>

        <h2 style="font-size: 1.35rem; margin-top: 20px;">${escapeHTML(q.question)}</h2>

        <div class="quiz-options-grid" id="quiz-options-container">
            ${q.options.map((opt, idx) => `
                <button type="button" class="quiz-option-btn" data-option="${idx}">
                    <span>${String.fromCharCode(65 + idx)}. ${escapeHTML(opt)}</span>
                    <span class="option-check"></span>
                </button>
            `).join("")}
        </div>

        <div id="quiz-feedback-container"></div>
    `;
}

function handleOptionSelect(selectedIndex) {
    if (quizAnswerLocked) return;
    quizAnswerLocked = true;

    const q = quizQuestions[currentQuestion];
    const correctIndex = q.answer;
    const isCorrect = selectedIndex === correctIndex;

    if (isCorrect) quizScore++;

    const optionsContainer = document.getElementById("quiz-options-container");
    const feedbackContainer = document.getElementById("quiz-feedback-container");

    if (optionsContainer) {
        const optionButtons = optionsContainer.querySelectorAll(".quiz-option-btn");
        optionButtons.forEach((btn, idx) => {
            btn.disabled = true;
            if (idx === correctIndex) {
                btn.classList.add("correct");
                btn.querySelector(".option-check").textContent = "✓";
            }
            if (idx === selectedIndex && !isCorrect) {
                btn.classList.add("incorrect");
                btn.querySelector(".option-check").textContent = "✗";
            }
        });
    }

    if (feedbackContainer) {
        feedbackContainer.innerHTML = `
            <div class="quiz-feedback-box ${isCorrect ? "correct" : "incorrect"}">
                <strong class="inline-icon-text">${isCorrect ? uiIcon("checkCircle", 15) : uiIcon("alert", 15)}<span>${isCorrect ? "Correct!" : "Incorrect"}</span></strong>
                <p style="margin-top: 6px; font-weight: normal;">${escapeHTML(q.explanation)}</p>
                <button type="button" class="primary-btn" id="next-question-btn" style="margin-top: 14px;">
                    ${currentQuestion + 1 < quizQuestions.length ? "Next Question →" : "View Final Results →"}
                </button>
            </div>
        `;

        const nextBtn = document.getElementById("next-question-btn");
        if (nextBtn) {
            nextBtn.focus();
            nextBtn.addEventListener("click", () => {
                currentQuestion++;
                if (currentQuestion < quizQuestions.length) {
                    renderQuizQuestion();
                } else {
                    renderQuizResult();
                }
            });
        }
    }
}

function renderQuizResult() {
    if (!quizArea) return;

    const total = quizQuestions.length;
    const percentage = Math.round((quizScore / total) * 100);

    let trophy = uiIcon("award", 30);
    let comment = "Outstanding performance! You've mastered these core fundamentals.";
    if (percentage < 60) {
        trophy = uiIcon("target", 30);
        comment = "Good effort! Review your notes and take the quiz again to sharpen your skills.";
    } else if (percentage < 85) {
        trophy = uiIcon("checkCircle", 30);
        comment = "Great job! A solid score with just a few areas to polish.";
    }

    quizArea.innerHTML = `
        <div class="quiz-icon">${trophy}</div>
        <h2>Quiz Completed!</h2>
        <p style="font-size: 1.12rem; font-weight: 700; color: var(--secondary); margin-bottom: 8px;">
            Your Score: ${quizScore} / ${total} (${percentage}%)
        </p>
        <p style="max-width: 480px; margin: 0 auto 24px;">${escapeHTML(comment)}</p>

        <div style="display: flex; gap: 12px; justify-content: center; flex-wrap: wrap;">
            <button type="button" class="primary-btn" id="restart-quiz">${uiIcon("refresh", 14)}<span>Retake Quiz</span></button>
            <button type="button" class="secondary-btn" data-go="dashboard">Return to Dashboard</button>
        </div>
    `;

    const restartBtn = document.getElementById("restart-quiz");
    if (restartBtn) restartBtn.addEventListener("click", startQuiz);

    quizArea.querySelectorAll("[data-go]").forEach(btn => {
        btn.addEventListener("click", () => openPage(btn.dataset.go));
    });
}

if (quizArea) {
    quizArea.addEventListener("click", event => {
        const optionBtn = event.target.closest("[data-option]");
        if (optionBtn && !quizAnswerLocked) {
            const selected = Number(optionBtn.dataset.option);
            handleOptionSelect(selected);
        }
    });

    const startBtn = document.getElementById("start-quiz");
    if (startBtn) {
        startBtn.addEventListener("click", startQuiz);
    }
}

const chatMessagesContainer = document.getElementById("chat-messages");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const clearChatBtn = document.getElementById("clear-chat-btn");
const attachFileBtn = document.getElementById("attach-file-btn");
const chatFileInput = document.getElementById("chat-file-input");
const chatAttachmentsBar = document.getElementById("chat-attachments-bar");

const MAX_CHAT_HISTORY_MESSAGES = 20; // Latest 10 user/assistant turns
const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const ALLOWED_ATTACHMENT_TYPES = {
    ".pdf": { label: "PDF", isImage: false },
    ".png": { label: "PNG", isImage: true },
    ".jpg": { label: "JPG", isImage: true },
    ".jpeg": { label: "JPEG", isImage: true },
    ".webp": { label: "WEBP", isImage: true },
    ".docx": { label: "DOCX", isImage: false },
    ".txt": { label: "TXT", isImage: false }
};

let chatHistory = [];
let pendingAttachments = [];

function appendChatMessage(message, sender = "ai", attachments = []) {
    if (!chatMessagesContainer) return;

    const msgDiv = document.createElement("div");
    msgDiv.className = `message ${sender}-message`;

    const senderTitle = sender === "ai" ? "Study AI Assistant" : (profile.name || "You");
    const timeNow = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const attachmentsHTML =
        sender === "user" && Array.isArray(attachments) && attachments.length
            ? `<div class="message-attachments">${attachments
                .map(
                    att =>
                        `<span class="message-attachment-pill">${uiIcon("paperclip", 12)}<span>${escapeHTML(att.name)} (${escapeHTML(att.typeLabel)})</span></span>`
                )
                .join("")}</div>`
            : "";
    const bodyHTML = sender === "ai"
        ? formatAIMessage(message)
        : escapeHTML(message).replace(/\n/g, "<br>");

    msgDiv.innerHTML = `
        <div class="message-sender">${escapeHTML(senderTitle)}</div>
        ${attachmentsHTML}
        <div class="message-body">${bodyHTML}</div>
        <span class="message-time">${timeNow}</span>
    `;

    chatMessagesContainer.appendChild(msgDiv);
    chatMessagesContainer.scrollTop = chatMessagesContainer.scrollHeight;
}

function unescapeMarkdownBackslashes(text) {
    const entityMap = {
        "\\": "&#92;",
        "`": "&#96;",
        "*": "&#42;",
        "_": "&#95;",
        "{": "&#123;",
        "}": "&#125;",
        "[": "&#91;",
        "]": "&#93;",
        "(": "&#40;",
        ")": "&#41;",
        "#": "&#35;",
        "+": "&#43;",
        "-": "&#45;",
        ".": "&#46;",
        "!": "&#33;"
    };
    return text.replace(/\\([\\`*_{}\[\]()#+\-.!])/g, (_, ch) => entityMap[ch] || ch);
}

function highlightCodeSnippet(rawCode, lang = "") {
    const cleanLang = (lang || "").toLowerCase();
    const isSlashCommentLang = /^(js|javascript|ts|typescript|java|c|cpp|c\+\+|cs|csharp|go|rust|php|swift|kotlin)$/.test(cleanLang);
    const tokenRegex = isSlashCommentLang
        ? /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:def|class|return|if|elif|else|for|while|break|continue|in|not|and|or|is|import|from|as|try|except|finally|raise|with|async|await|lambda|yield|const|let|var|function|switch|case|default|export|True|False|None|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b)/g
        : /(#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:def|class|return|if|elif|else|for|while|break|continue|in|not|and|or|is|import|from|as|try|except|finally|raise|with|async|await|lambda|yield|const|let|var|function|switch|case|default|export|SELECT|FROM|WHERE|JOIN|INNER|LEFT|RIGHT|ON|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|GROUP|BY|ORDER|LIMIT|True|False|None|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b)/g;
    let out = "";
    let lastIndex = 0;
    let match;
    while ((match = tokenRegex.exec(rawCode)) !== null) {
        if (match.index > lastIndex) {
            out += escapeHTML(rawCode.slice(lastIndex, match.index));
        }
        const tok = match[0];
        let cls = "tok-keyword";
        if (tok.startsWith("#") || tok.startsWith("//") || tok.startsWith("/*")) {
            cls = "tok-comment";
        } else if (tok.startsWith("\"") || tok.startsWith("'")) {
            cls = "tok-string";
        } else if (/^\d/.test(tok)) {
            cls = "tok-number";
        }
        out += `<span class="${cls}">${escapeHTML(tok)}</span>`;
        lastIndex = tokenRegex.lastIndex;
    }
    if (lastIndex < rawCode.length) {
        out += escapeHTML(rawCode.slice(lastIndex));
    }
    return out;
}

function formatAIMessage(text) {
    if (!text) return "";

    const normalized = String(text).replace(/\r\n?/g, "\n");
    const codeBlocks = [];

    // 1. Extract fenced code blocks first so inner Python/code syntax is preserved untouched
    const withCodeTokens = normalized.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
        const cleanLang = (lang || "").trim();
        const cleanCode = code.replace(/\n+$/, "");
        const langHeader = `<div class="chat-code-lang"><span class="code-lang-dot"></span><span>${escapeHTML(cleanLang || "code")}</span></div>`;
        const html = `<div class="chat-code-block">${langHeader}<pre><code>${highlightCodeSnippet(cleanCode, cleanLang)}</code></pre></div>`;
        const idx = codeBlocks.length;
        codeBlocks.push(html);
        return `\n@@CODEBLOCK_${idx}@@\n`;
    });

    // 2. Escape all remaining HTML to prevent XSS
    let safeText = escapeHTML(withCodeTokens);

    // 3. Extract inline code before bold/italic/backslash parsing
    const inlineCodes = [];
    safeText = safeText.replace(/`([^`\n]+)`/g, (_, code) => {
        const idx = inlineCodes.length;
        inlineCodes.push(`<code class="chat-inline-code">${code}</code>`);
        return `@@INLINECODE_${idx}@@`;
    });

    // 4. Convert literal backslash-escaped punctuation (e.g. \*, \###) into safe HTML entities
    safeText = unescapeMarkdownBackslashes(safeText);

    const formatInline = (line) => {
        let out = line;
        out = out.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
        out = out.replace(/__(.+?)__/g, "<strong>$1</strong>");
        out = out.replace(/(^|[^\w*])\*([^\s*](?:[^*]*?[^\s*])?)\*(?=[^\w*]|$)/g, "$1<em>$2</em>");
        out = out.replace(/(^|[^\w_])_([^\s_](?:[^_]*?[^\s_])?)_(?=[^\w_]|$)/g, "$1<em>$2</em>");
        out = out.replace(/@@INLINECODE_(\d+)@@/g, (_, idx) => inlineCodes[Number(idx)] || "");
        return out;
    };

    // 5. Parse block elements line by line
    const lines = safeText.split("\n");
    const htmlBlocks = [];
    let paragraphLines = [];
    let listType = null;
    let listItems = [];

    const flushParagraph = () => {
        if (paragraphLines.length) {
            htmlBlocks.push(`<p>${paragraphLines.map(formatInline).join("<br>")}</p>`);
            paragraphLines = [];
        }
    };

    const flushList = () => {
        if (listType && listItems.length) {
            htmlBlocks.push(`<${listType}>${listItems.map(item => `<li>${formatInline(item)}</li>`).join("")}</${listType}>`);
            listType = null;
            listItems = [];
        }
    };

    for (const line of lines) {
        const trimmed = line.trim();

        if (!trimmed) {
            flushParagraph();
            flushList();
            continue;
        }

        const codeMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
        if (codeMatch) {
            flushParagraph();
            flushList();
            htmlBlocks.push(codeBlocks[Number(codeMatch[1])] || "");
            continue;
        }

        const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
        if (headingMatch) {
            flushParagraph();
            flushList();
            const level = headingMatch[1].length;
            htmlBlocks.push(`<h${level}>${formatInline(headingMatch[2])}</h${level}>`);
            continue;
        }

        const ulMatch = line.match(/^\s*[-*•]\s+(.+)$/);
        if (ulMatch) {
            flushParagraph();
            if (listType !== "ul") {
                flushList();
                listType = "ul";
            }
            listItems.push(ulMatch[1]);
            continue;
        }

        const olMatch = line.match(/^\s*\d+\.\s+(.+)$/);
        if (olMatch) {
            flushParagraph();
            if (listType !== "ol") {
                flushList();
                listType = "ol";
            }
            listItems.push(olMatch[1]);
            continue;
        }

        flushList();
        paragraphLines.push(trimmed);
    }

    flushParagraph();
    flushList();

    return htmlBlocks.join("");
}

function showTypingIndicator() {
    const indicator = document.createElement("div");
    indicator.className = "message ai-message typing-indicator-msg";
    indicator.id = "chat-typing-indicator";
    indicator.innerHTML = `
        <div class="typing-indicator">
            <span class="typing-dot"></span>
            <span class="typing-dot"></span>
            <span class="typing-dot"></span>
        </div>
    `;
    chatMessagesContainer.appendChild(indicator);
    chatMessagesContainer.scrollTop = chatMessagesContainer.scrollHeight;
}

function hideTypingIndicator() {
    const indicator = document.getElementById("chat-typing-indicator");
    if (indicator) indicator.remove();
}

let isChatBusy = false;

function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileExtension(filename) {
    const dotIndex = (filename || "").lastIndexOf(".");
    return dotIndex >= 0 ? filename.slice(dotIndex).toLowerCase() : "";
}

function renderPendingAttachments() {
    if (!chatAttachmentsBar) return;

    if (!pendingAttachments.length) {
        chatAttachmentsBar.innerHTML = "";
        chatAttachmentsBar.classList.add("hidden");
        return;
    }

    chatAttachmentsBar.classList.remove("hidden");
    chatAttachmentsBar.innerHTML = pendingAttachments
        .map(att => {
            const previewHTML = att.isImage && att.previewUrl
                ? `<img class="attachment-thumb" src="${escapeHTML(att.previewUrl)}" alt="${escapeHTML(att.name)}">`
                : `<div class="attachment-file-badge">${escapeHTML(att.typeLabel)}</div>`;

            return `
                <div class="attachment-chip">
                    ${previewHTML}
                    <div class="attachment-meta">
                        <span class="attachment-name" title="${escapeHTML(att.name)}">${escapeHTML(att.name)}</span>
                        <span class="attachment-type">${escapeHTML(att.typeLabel)} • ${escapeHTML(formatFileSize(att.size))}</span>
                    </div>
                    <button type="button" class="attachment-remove-btn" data-remove-attachment="${escapeHTML(att.id)}"
                        title="Remove attachment" aria-label="Remove ${escapeHTML(att.name)}" ${isChatBusy ? "disabled" : ""}>✕</button>
                </div>
            `;
        })
        .join("");
}

function clearPendingAttachments() {
    pendingAttachments.forEach(att => {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
    });
    pendingAttachments = [];
    if (chatFileInput) chatFileInput.value = "";
    renderPendingAttachments();
}

function addSelectedFiles(fileList) {
    if (!fileList || !fileList.length) return;

    for (const file of Array.from(fileList)) {
        const ext = getFileExtension(file.name);
        const typeInfo = ALLOWED_ATTACHMENT_TYPES[ext];
        if (!typeInfo) {
            showToast(
                `Unsupported file "${file.name}". Allowed: PDF, PNG, JPG, JPEG, WEBP, DOCX, TXT.`,
                "error"
            );
            continue;
        }
        if (file.size === 0) {
            showToast(`"${file.name}" is empty and cannot be attached.`, "error");
            continue;
        }
        if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
            showToast(`"${file.name}" exceeds the 10 MB size limit.`, "error");
            continue;
        }
        if (pendingAttachments.length >= 10) {
            showToast("You can attach up to 10 files per message.", "error");
            break;
        }

        const duplicate = pendingAttachments.some(
            att =>
                att.name === file.name &&
                att.size === file.size &&
                att.file.lastModified === file.lastModified
        );
        if (duplicate) continue;

        pendingAttachments.push({
            id: generateId("att"),
            file,
            name: file.name,
            ext,
            typeLabel: typeInfo.label,
            size: file.size,
            isImage: typeInfo.isImage,
            previewUrl: typeInfo.isImage ? URL.createObjectURL(file) : null
        });
    }

    if (chatFileInput) chatFileInput.value = "";
    renderPendingAttachments();
}

if (attachFileBtn && chatFileInput) {
    attachFileBtn.addEventListener("click", () => {
        if (!isChatBusy) chatFileInput.click();
    });

    chatFileInput.addEventListener("change", () => {
        addSelectedFiles(chatFileInput.files);
    });
}

if (chatAttachmentsBar) {
    chatAttachmentsBar.addEventListener("click", event => {
        const removeBtn = event.target.closest("[data-remove-attachment]");
        if (!removeBtn || isChatBusy) return;

        const attId = removeBtn.dataset.removeAttachment;
        const target = pendingAttachments.find(a => a.id === attId);
        if (target && target.previewUrl) {
            URL.revokeObjectURL(target.previewUrl);
        }
        pendingAttachments = pendingAttachments.filter(a => a.id !== attId);
        renderPendingAttachments();
    });
}

async function generateAIStudyResponse(query, history, attachments = []) {
    if (attachments.length > 0) {
        const formData = new FormData();
        formData.append("prompt", query);
        formData.append("history", JSON.stringify(history.slice(-MAX_CHAT_HISTORY_MESSAGES)));
        attachments.forEach(att => {
            formData.append("files", att.file, att.name);
        });

        const data = await apiRequest("/api/chat/upload", {
            method: "POST",
            body: formData
        });
        if (!data || !data.response) {
            throw new Error("The AI assistant returned an unexpected response.");
        }
        return data.response;
    }

    const data = await apiRequest("/api/chat", {
        method: "POST",
        body: {
            prompt: query,
            history: history.slice(-MAX_CHAT_HISTORY_MESSAGES)
        }
    });
    if (!data || !data.response) {
        throw new Error("The AI assistant returned an unexpected response.");
    }
    return data.response;
}

function setChatBusyState(busy) {
    isChatBusy = busy;
    const sendBtn = document.getElementById("send-chat-btn");
    if (chatInput) chatInput.disabled = busy;
    if (sendBtn) sendBtn.disabled = busy;
    if (attachFileBtn) attachFileBtn.disabled = busy;
    document.querySelectorAll(".prompt-chip").forEach(chip => {
        chip.disabled = busy;
    });
    document.querySelectorAll(".attachment-remove-btn").forEach(btn => {
        btn.disabled = busy;
    });
}

async function submitChatQuery(rawText, allowAttachments = true) {
    const text = (rawText || "").trim();
    const attachmentsToSend = allowAttachments ? [...pendingAttachments] : [];

    if ((!text && attachmentsToSend.length === 0) || isChatBusy) {
        if (!text && attachmentsToSend.length === 0 && chatInput) {
            chatInput.focus();
        }
        return;
    }

    const displayPrompt = text || "Please analyze the attached file(s).";
    appendChatMessage(displayPrompt, "user", attachmentsToSend);
    if (chatInput) chatInput.value = "";
    if (allowAttachments && attachmentsToSend.length > 0) {
        clearPendingAttachments();
    }

    setChatBusyState(true);
    showTypingIndicator();

    try {
        const recentHistory = chatHistory.slice(-MAX_CHAT_HISTORY_MESSAGES);
        const reply = await generateAIStudyResponse(text, recentHistory, attachmentsToSend);
        hideTypingIndicator();
        appendChatMessage(reply, "ai");

        const attachmentNote = attachmentsToSend.length
            ? `[Attached files: ${attachmentsToSend.map(a => `${a.name} (${a.typeLabel})`).join(", ")}]\n`
            : "";
        chatHistory.push(
            { role: "user", content: `${attachmentNote}${displayPrompt}` },
            { role: "assistant", content: reply }
        );
        if (chatHistory.length > MAX_CHAT_HISTORY_MESSAGES) {
            chatHistory = chatHistory.slice(-MAX_CHAT_HISTORY_MESSAGES);
        }
    } catch (error) {
        hideTypingIndicator();
        const friendlyMsg =
            error && error.message
                ? error.message
                : "Unable to get a response from Study AI right now. Please try again.";
        showToast(friendlyMsg, "error");
        appendChatMessage(
            `**AI Assistant Unavailable:** ${friendlyMsg}`,
            "ai"
        );
    } finally {
        setChatBusyState(false);
        if (chatInput) chatInput.focus();
    }
}

if (chatForm) {
    chatForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (!chatInput) return;
        await submitChatQuery(chatInput.value, true);
    });
}

const promptChips = document.querySelectorAll(".prompt-chip");
promptChips.forEach(chip => {
    chip.addEventListener("click", () => {
        const query = chip.dataset.query;
        if (!query || isChatBusy) return;
        submitChatQuery(query, false);
    });
});

if (clearChatBtn) {
    clearChatBtn.addEventListener("click", () => {
        showConfirmModal({
            title: "Clear Chat History",
            message: "Do you want to reset the conversation?",
            icon: "🤖",
            confirmText: "Clear Chat",
            onConfirm: () => {
                chatHistory = [];
                clearPendingAttachments();
                if (chatMessagesContainer) {
                    chatMessagesContainer.innerHTML = `
                        <div class="message ai-message">
                            <div class="message-sender">Study AI Assistant</div>
                            <div class="message-body">
                                Conversation cleared. Ready to start fresh! What topic would you like to explore?
                            </div>
                            <span class="message-time">Just now</span>
                        </div>
                    `;
                }
                showToast("Chat reset.", "info");
            }
        });
    });
}

function resetGoalEditMode() {
    editingGoalId = null;
    const input = document.getElementById("goal-title");
    const submitBtn = document.getElementById("add-goal-btn");
    const cancelBtn = document.getElementById("cancel-goal-edit");
    if (input) input.value = "";
    if (submitBtn) submitBtn.textContent = "+ Add Goal";
    if (cancelBtn) cancelBtn.classList.add("hidden");
}

function renderGoals() {
    const container = document.getElementById("goals-list");
    const desc = document.getElementById("goals-progress-desc");
    const percentageTag = document.getElementById("goals-percentage-tag");
    const progressBar = document.getElementById("goals-progress-bar");

    if (!container) return;

    const totalGoals = goals.length;
    const completedGoals = goals.filter(g => g.completed).length;
    const rate = totalGoals > 0 ? Math.round((completedGoals / totalGoals) * 100) : 0;

    if (desc) desc.textContent = `${completedGoals} of ${totalGoals} goals achieved`;
    if (percentageTag) percentageTag.textContent = `${rate}%`;
    if (progressBar) progressBar.style.width = `${rate}%`;

    if (!goals.length) {
        container.innerHTML = `<p class="empty-message">No goals added yet. Set your first academic target above!</p>`;
        return;
    }

    container.innerHTML = goals.map(goal => `
        <div class="goal-item ${goal.completed ? "is-completed" : ""}">
            <div>
                <strong class="inline-icon-text">${uiIcon("target", 14)}<span>${escapeHTML(goal.title)}</span></strong>
                <small>${goal.completed ? "Completed Milestone" : "In Progress"}</small>
            </div>

            <div class="task-actions">
                <button type="button" class="complete-btn" data-complete-goal="${goal.id}" title="Toggle completion">
                    ${goal.completed ? `${uiIcon("undo", 12)}<span>Undo</span>` : `${uiIcon("check", 12)}<span>Complete</span>`}
                </button>
                <button type="button" class="edit-btn" data-edit-goal="${goal.id}" title="Edit goal">
                    Edit
                </button>
                <button type="button" class="delete-btn" data-delete-goal="${goal.id}" title="Delete goal">
                    Delete
                </button>
            </div>
        </div>
    `).join("");
}

const goalForm = document.getElementById("goal-form");
const cancelGoalEditBtn = document.getElementById("cancel-goal-edit");
if (cancelGoalEditBtn) {
    cancelGoalEditBtn.addEventListener("click", resetGoalEditMode);
}

if (goalForm) {
    goalForm.addEventListener("submit", async event => {
        event.preventDefault();
        const input = document.getElementById("goal-title");
        const submitBtn = document.getElementById("add-goal-btn");
        if (!input) return;

        const title = input.value.trim();
        if (!title) return;

        if (submitBtn) submitBtn.disabled = true;
        try {
            if (editingGoalId !== null) {
                const updated = await apiRequest(`/api/goals/${editingGoalId}`, {
                    method: "PUT",
                    body: { title }
                });
                goals = goals.map(g => (g.id === editingGoalId ? updated : g));
                resetGoalEditMode();
                renderGoals();
                renderDashboard();
                showToast("Goal updated!", "success");
            } else {
                const created = await apiRequest("/api/goals", {
                    method: "POST",
                    body: { title, completed: false }
                });
                goals.unshift(created);
                input.value = "";
                renderGoals();
                renderDashboard();
                showToast("Goal added to your roadmap!", "success");
            }
        } catch (error) {
            showToast(error.message, "error");
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });
}

const goalsListContainer = document.getElementById("goals-list");
if (goalsListContainer) {
    goalsListContainer.addEventListener("click", async event => {
        const completeBtn = event.target.closest("[data-complete-goal]");
        const editBtn = event.target.closest("[data-edit-goal]");
        const deleteBtn = event.target.closest("[data-delete-goal]");

        if (completeBtn) {
            const goalId = Number(completeBtn.dataset.completeGoal);
            const goal = goals.find(g => g.id === goalId);
            if (!goal) return;

            completeBtn.disabled = true;
            try {
                const updated = await apiRequest(`/api/goals/${goalId}`, {
                    method: "PATCH",
                    body: { completed: !goal.completed }
                });
                goals = goals.map(g => (g.id === goalId ? updated : g));
                renderGoals();
                renderDashboard();

                if (updated.completed) {
                    showToast("Milestone achieved!", "success");
                } else {
                    showToast("Goal marked in progress.", "info");
                }
            } catch (error) {
                showToast(error.message, "error");
            } finally {
                completeBtn.disabled = false;
            }
            return;
        }

        if (editBtn) {
            const goalId = Number(editBtn.dataset.editGoal);
            const goal = goals.find(g => g.id === goalId);
            if (!goal) return;

            editingGoalId = goalId;
            const input = document.getElementById("goal-title");
            const submitBtn = document.getElementById("add-goal-btn");
            const cancelBtn = document.getElementById("cancel-goal-edit");
            if (input) {
                input.value = goal.title;
                input.focus();
            }
            if (submitBtn) submitBtn.textContent = "Update Goal";
            if (cancelBtn) cancelBtn.classList.remove("hidden");
            goalForm?.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
        }

        if (deleteBtn) {
            const goalId = Number(deleteBtn.dataset.deleteGoal);
            const goal = goals.find(g => g.id === goalId);
            if (!goal) return;

            showConfirmModal({
                title: "Delete Goal",
                message: `Are you sure you want to delete "${goal.title}"?`,
                icon: "🚀",
                confirmText: "Delete Goal",
                onConfirm: async () => {
                    try {
                        await apiRequest(`/api/goals/${goalId}`, { method: "DELETE" });
                        goals = goals.filter(g => g.id !== goalId);
                        if (editingGoalId === goalId) resetGoalEditMode();
                        renderGoals();
                        renderDashboard();
                        showToast("Goal removed.", "info");
                    } catch (error) {
                        showToast(error.message, "error");
                    }
                }
            });
        }
    });
}

function renderProfile() {
    const nameInput = document.getElementById("profile-name");
    const emailInput = document.getElementById("profile-email");
    const courseInput = document.getElementById("profile-course");
    const collegeInput = document.getElementById("profile-college");

    if (nameInput) nameInput.value = profile.name || "";
    if (emailInput) emailInput.value = profile.email || "";
    if (courseInput) courseInput.value = profile.course || "";
    if (collegeInput) collegeInput.value = profile.college || "";

    updateProfileDisplay();
}

function updateProfileDisplay() {
    const displayName = profile.name && profile.name.trim() ? profile.name.trim() : "Student";
    const initial = displayName.charAt(0).toUpperCase();

    const welcomeName = document.getElementById("welcome-name");
    if (welcomeName) welcomeName.textContent = displayName;

    const sidebarName = document.getElementById("sidebar-name");
    const sidebarAvatar = document.getElementById("sidebar-avatar");
    if (sidebarName) sidebarName.textContent = displayName;
    if (sidebarAvatar) sidebarAvatar.textContent = initial;

    const headerAvatar = document.getElementById("header-avatar");
    if (headerAvatar) headerAvatar.textContent = initial;

    const profileAvatar = document.getElementById("profile-avatar");
    const previewName = document.getElementById("profile-preview-name");
    const previewCourse = document.getElementById("profile-preview-course");
    const previewCollege = document.getElementById("profile-preview-college");

    if (profileAvatar) profileAvatar.textContent = initial;
    if (previewName) previewName.textContent = displayName;
    if (previewCourse) previewCourse.textContent = profile.course || "Active Student";
    if (previewCollege) previewCollege.textContent = profile.college || "University";
}

const profileForm = document.getElementById("profile-form");
if (profileForm) {
    profileForm.addEventListener("submit", async event => {
        event.preventDefault();

        const nameInput = document.getElementById("profile-name");
        const emailInput = document.getElementById("profile-email");
        const courseInput = document.getElementById("profile-course");
        const collegeInput = document.getElementById("profile-college");
        const submitBtn = document.getElementById("save-profile-btn");

        if (!nameInput) return;

        const updatedName = nameInput.value.trim() || "Student";
        const updatedEmail = emailInput ? emailInput.value.trim() : "";
        const updatedCourse = courseInput ? courseInput.value.trim() : "";
        const updatedCollege = collegeInput ? collegeInput.value.trim() : "";

        if (submitBtn) submitBtn.disabled = true;
        try {
            profile = await apiRequest("/api/profile", {
                method: "PUT",
                body: {
                    name: updatedName,
                    email: updatedEmail,
                    course: updatedCourse,
                    college: updatedCollege
                }
            });
            updateProfileDisplay();
            showToast("Profile details updated successfully!", "success");
        } catch (error) {
            showToast(error.message, "error");
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });
}

function renderDashboard() {
    const totalSubjectsEl = document.getElementById("total-subjects");
    const totalAssignmentsEl = document.getElementById("total-assignments");
    const completedTasksEl = document.getElementById("completed-tasks");
    const totalSessionsStatEl = document.getElementById("total-sessions-stat");

    const totalSub = subjects.length;
    const totalAsg = assignments.length;
    const completedAsg = assignments.filter(a => a.completed).length;
    const pendingAsg = totalAsg - completedAsg;
    const totalSessions = timetable.length;

    if (totalSubjectsEl) totalSubjectsEl.textContent = totalSub;
    if (totalAssignmentsEl) totalAssignmentsEl.textContent = totalAsg;
    if (completedTasksEl) completedTasksEl.textContent = completedAsg;
    if (totalSessionsStatEl) totalSessionsStatEl.textContent = totalSessions;

    const pendingBadge = document.getElementById("pending-tasks-badge");
    const completionBadge = document.getElementById("completion-rate-badge");
    const footnoteAsg = document.getElementById("total-assignments-footnote");

    if (pendingBadge) pendingBadge.textContent = `${pendingAsg} Pending`;
    if (footnoteAsg) footnoteAsg.textContent = `${totalAsg} total tasks tracked`;

    const completionRate = totalAsg > 0 ? Math.round((completedAsg / totalAsg) * 100) : 0;
    if (completionBadge) completionBadge.textContent = `${completionRate}% Done`;

    const progressPercentageLabel = document.getElementById("progress-percentage");
    const progressBar = document.getElementById("dashboard-progress-bar");
    if (progressPercentageLabel) progressPercentageLabel.textContent = `${completionRate}%`;
    if (progressBar) progressBar.style.width = `${completionRate}%`;

    const dashboardSubjects = document.getElementById("dashboard-subjects");
    if (dashboardSubjects) {
        if (!subjects.length) {
            dashboardSubjects.innerHTML = `<p class="empty-message">No subjects added yet.</p>`;
        } else {
            dashboardSubjects.innerHTML = subjects.slice(0, 4).map(sub => `
                <div class="subject-item">
                    <div>
                        <strong class="inline-icon-text">${uiIcon("book", 14)}<span>${escapeHTML(sub.name)}</span></strong>
                        <small>Active Subject</small>
                    </div>
                    <span class="nav-badge">Active</span>
                </div>
            `).join("");
        }
    }

    const dashboardTimetable = document.getElementById("dashboard-timetable");
    if (dashboardTimetable) {
        sortTimetableChronologically();
        if (!timetable.length) {
            dashboardTimetable.innerHTML = `<p class="empty-message">No upcoming sessions. Plan one now!</p>`;
        } else {
            dashboardTimetable.innerHTML = timetable.slice(0, 3).map(item => `
                <div class="session-item">
                    <div>
                        <strong>${escapeHTML(item.topic)}</strong>
                        <small class="inline-icon-text">${uiIcon("book", 12)}<span>${escapeHTML(item.subject)} • ${escapeHTML(formatDisplayDate(item.date))}</span></small>
                    </div>
                    <span class="session-time-val" style="font-size: 0.82rem;">
                        ${escapeHTML(normalizeTime(item.time))} ${escapeHTML(item.period || "PM")}
                    </span>
                </div>
            `).join("");
        }
    }

    const dashboardAssignments = document.getElementById("dashboard-assignments");
    if (dashboardAssignments) {
        if (!assignments.length) {
            dashboardAssignments.innerHTML = `<p class="empty-message">No assignments yet. Add your first task!</p>`;
        } else {
            dashboardAssignments.innerHTML = assignments.slice(0, 4).map(item => `
                <div class="task-item ${item.completed ? "is-completed" : ""}">
                    <div>
                        <strong>${escapeHTML(item.title)}</strong>
                        <small class="inline-icon-text">${uiIcon("book", 12)}<span>${escapeHTML(item.subject)} • Due: ${escapeHTML(formatDisplayDate(item.date))}</span></small>
                    </div>
                    <span class="status-pill ${item.completed ? "completed" : "pending"}">${item.completed ? "Done" : "Due"}</span>
                </div>
            `).join("");
        }
    }

    const dashboardGoals = document.getElementById("dashboard-goals");
    if (dashboardGoals) {
        if (!goals.length) {
            dashboardGoals.innerHTML = `<p class="empty-message">No goals set yet.</p>`;
        } else {
            dashboardGoals.innerHTML = goals.slice(0, 3).map(goal => `
                <div class="goal-item ${goal.completed ? "is-completed" : ""}">
                    <div>
                        <strong class="inline-icon-text">${uiIcon("target", 14)}<span>${escapeHTML(goal.title)}</span></strong>
                        <small>${goal.completed ? "Completed Milestone" : "In Progress"}</small>
                    </div>
                    <span class="status-pill ${goal.completed ? "completed" : "pending"}">${goal.completed ? "Done" : "Active"}</span>
                </div>
            `).join("");
        }
    }

    updateSidebarBadges();
}

function setCurrentDate() {
    const dateEl = document.getElementById("current-date");
    if (!dateEl) return;

    const today = new Date();
    const formatted = today.toLocaleDateString("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
        year: "numeric"
    });

    dateEl.textContent = `Today is ${formatted} • Ready to learn!`;
}

async function fetchAllDataFromAPI() {
    const [apiProfile, apiSubjects, apiTimetable, apiAssignments, apiNotes, apiGoals] = await Promise.all([
        apiRequest("/api/profile"),
        apiRequest("/api/subjects"),
        apiRequest("/api/timetable"),
        apiRequest("/api/assignments"),
        apiRequest("/api/notes"),
        apiRequest("/api/goals")
    ]);

    profile = apiProfile || profile;
    subjects = Array.isArray(apiSubjects) ? apiSubjects : [];
    timetable = Array.isArray(apiTimetable) ? apiTimetable : [];
    assignments = Array.isArray(apiAssignments) ? apiAssignments : [];
    notes = Array.isArray(apiNotes) ? apiNotes : [];
    goals = Array.isArray(apiGoals) ? apiGoals : [];
}

function renderAllViews() {
    updateProfileDisplay();
    renderDashboard();
    renderSubjects();
    renderTimetable();
    renderAssignments();
    renderNotes();
    renderGoals();
    renderProfile();
    updateSubjectDatalists();
    updateSidebarBadges();
}

const authView = document.getElementById("auth-view");
const appContainer = document.getElementById("app-container");
const loginForm = document.getElementById("login-form");
const signupForm = document.getElementById("signup-form");
const authMessageEl = document.getElementById("auth-message");
const tabLoginBtn = document.getElementById("tab-login-btn");
const tabSignupBtn = document.getElementById("tab-signup-btn");
const sidebarLogoutBtn = document.getElementById("sidebar-logout-btn");
const topbarLogoutBtn = document.getElementById("topbar-logout-btn");

function setAuthMessage(message = "", type = "error") {
    if (!authMessageEl) return;
    if (!message) {
        authMessageEl.textContent = "";
        authMessageEl.className = "auth-alert hidden";
        return;
    }
    authMessageEl.textContent = message;
    authMessageEl.className = `auth-alert ${type}`;
}

function switchAuthTab(mode = "login") {
    const isSignup = mode === "signup";
    if (tabLoginBtn) tabLoginBtn.classList.toggle("active", !isSignup);
    if (tabSignupBtn) tabSignupBtn.classList.toggle("active", isSignup);
    if (loginForm) loginForm.classList.toggle("hidden", isSignup);
    if (signupForm) signupForm.classList.toggle("hidden", !isSignup);
    setAuthMessage("");
}

function showAuthView(mode = "login", notice = "", noticeType = "error") {
    if (appContainer) appContainer.classList.add("hidden");
    if (authView) authView.classList.remove("hidden");
    switchAuthTab(mode);
    if (notice) setAuthMessage(notice, noticeType);
    closeMobileSidebar();
}

function showAppView() {
    if (authView) authView.classList.add("hidden");
    if (appContainer) appContainer.classList.remove("hidden");
    setAuthMessage("");
}

function resetQuizUI() {
    currentQuestion = 0;
    quizScore = 0;
    quizAnswerLocked = false;
    if (quizArea) {
        quizArea.innerHTML = `
            <div class="quiz-hero-badge">CS FUNDAMENTALS</div>
            <div class="quiz-icon" aria-hidden="true">${uiIcon("target", 32)}</div>
            <h2>Ready to test your knowledge?</h2>
            <p>Take an interactive quick quiz covering HTML, CSS, JavaScript, SQL, and Python concepts.</p>
            <ul class="quiz-feature-list">
                <li>${uiIcon("check", 16)}<span>5 multiple choice questions</span></li>
                <li>${uiIcon("check", 16)}<span>Instant answer feedback & explanations</span></li>
                <li>${uiIcon("check", 16)}<span>Comprehensive score report</span></li>
            </ul>
            <button class="primary-btn pulse-glow" id="start-quiz">Start Quiz Now →</button>
        `;
        const startBtn = document.getElementById("start-quiz");
        if (startBtn) startBtn.addEventListener("click", startQuiz);
    }
}

function resetUserWorkspaceState() {
    currentUser = null;
    subjects = [];
    assignments = [];
    timetable = [];
    notes = [];
    goals = [];
    profile = {
        name: "Student",
        email: "",
        course: "",
        college: ""
    };
    currentAssignmentFilter = "all";
    document.querySelectorAll("#assignment-filters .filter-chip").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.filter === "all");
    });

    resetSubjectEditMode();
    resetTimetableEditMode();
    resetAssignmentEditMode();
    resetNoteEditMode();
    resetGoalEditMode();
    resetQuizUI();

    chatHistory = [];
    clearPendingAttachments();
    if (chatInput) chatInput.value = "";
    if (chatMessagesContainer) {
        chatMessagesContainer.innerHTML = `
            <div class="message ai-message">
                <div class="message-sender">Study AI Assistant</div>
                <div class="message-body">
                    Hello! I am your <strong>Study AI Assistant</strong>. Ask me anything about
                    programming, algorithms, databases, web development, or upload PDFs, diagrams, and notes
                    for guided help.
                </div>
                <span class="message-time">Just now</span>
            </div>
        `;
    }

    renderAllViews();
}

let handlingUnauthorized = false;
function handleUnauthorizedSession(message = "Your session expired. Please log in again.") {
    if (handlingUnauthorized) return;
    handlingUnauthorized = true;
    setStoredToken(null);
    resetUserWorkspaceState();
    showAuthView("login", message, "error");
    setTimeout(() => {
        handlingUnauthorized = false;
    }, 300);
}

async function enterAuthenticatedWorkspace(user) {
    currentUser = user;
    await fetchAllDataFromAPI();
    showAppView();

    const hash = window.location.hash.replace("#", "");
    if (hash && document.getElementById(hash)) {
        openPage(hash);
    } else {
        openPage("dashboard");
    }
    renderAllViews();
}

async function logoutUser() {
    const token = getStoredToken();
    if (token) {
        try {
            await apiRequest("/api/auth/logout", {
                method: "POST",
                skipAuthRedirect: true
            });
        } catch {
            // Stateless JWT logout proceeds by clearing client session token
        }
    }
    setStoredToken(null);
    resetUserWorkspaceState();
    history.replaceState(null, "", "#dashboard");
    showAuthView("login", "You have been logged out.", "success");
    showToast("Logged out successfully.", "info");
}

document.querySelectorAll("[data-auth-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
        switchAuthTab(btn.dataset.authTab);
    });
});

document.querySelectorAll("[data-toggle-password]").forEach(btn => {
    btn.addEventListener("click", () => {
        const input = document.getElementById(btn.dataset.togglePassword);
        if (!input) return;
        const showing = input.type === "text";
        input.type = showing ? "password" : "text";
        btn.textContent = showing ? "Show" : "Hide";
        btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    });
});

if (loginForm) {
    loginForm.addEventListener("submit", async event => {
        event.preventDefault();
        const emailInput = document.getElementById("login-email");
        const passwordInput = document.getElementById("login-password");
        const submitBtn = document.getElementById("login-submit-btn");
        if (!emailInput || !passwordInput) return;

        const email = emailInput.value.trim().toLowerCase();
        const password = passwordInput.value;

        if (!email || !password) {
            setAuthMessage("Please enter both your email and password.", "error");
            return;
        }
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
            setAuthMessage("Please enter a valid email address.", "error");
            emailInput.focus();
            return;
        }

        setAuthMessage("");
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = "Signing in...";
        }

        try {
            const authData = await apiRequest("/api/auth/login", {
                method: "POST",
                body: { email, password },
                skipAuthRedirect: true
            });
            resetUserWorkspaceState();
            setStoredToken(authData.access_token);
            loginForm.reset();
            await enterAuthenticatedWorkspace(authData.user);
            showToast(`Welcome back, ${authData.user.name}!`, "success");
        } catch (error) {
            setAuthMessage(error.message || "Invalid email or password.", "error");
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = "Sign In →";
            }
        }
    });
}

if (signupForm) {
    signupForm.addEventListener("submit", async event => {
        event.preventDefault();
        const nameInput = document.getElementById("signup-name");
        const emailInput = document.getElementById("signup-email");
        const passwordInput = document.getElementById("signup-password");
        const confirmInput = document.getElementById("signup-confirm-password");
        const submitBtn = document.getElementById("signup-submit-btn");
        if (!nameInput || !emailInput || !passwordInput || !confirmInput) return;

        const name = nameInput.value.trim();
        const email = emailInput.value.trim().toLowerCase();
        const password = passwordInput.value;
        const confirm_password = confirmInput.value;

        if (!name || !email || !password || !confirm_password) {
            setAuthMessage("Please complete all required fields.", "error");
            return;
        }
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
            setAuthMessage("Please enter a valid email address.", "error");
            emailInput.focus();
            return;
        }
        if (password.length < 8) {
            setAuthMessage("Password must be at least 8 characters long.", "error");
            passwordInput.focus();
            return;
        }
        if (password !== confirm_password) {
            setAuthMessage("Password and Confirm Password do not match.", "error");
            confirmInput.focus();
            return;
        }

        setAuthMessage("");
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = "Creating account...";
        }

        try {
            const authData = await apiRequest("/api/auth/signup", {
                method: "POST",
                body: { name, email, password, confirm_password },
                skipAuthRedirect: true
            });
            resetUserWorkspaceState();
            setStoredToken(authData.access_token);
            signupForm.reset();
            await enterAuthenticatedWorkspace(authData.user);
            showToast(`Account created! Welcome, ${authData.user.name}.`, "success");
        } catch (error) {
            setAuthMessage(error.message || "Could not create account.", "error");
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = "Create Account →";
            }
        }
    });
}

if (sidebarLogoutBtn) {
    sidebarLogoutBtn.addEventListener("click", logoutUser);
}
if (topbarLogoutBtn) {
    topbarLogoutBtn.addEventListener("click", logoutUser);
}

async function initializeApp() {
    setCurrentDate();
    const token = getStoredToken();
    if (!token) {
        resetUserWorkspaceState();
        showAuthView("login");
        return;
    }

    try {
        const user = await apiRequest("/api/auth/me");
        await enterAuthenticatedWorkspace(user);
        console.log("STUDY AI initialized with authenticated user session.");
    } catch (error) {
        console.warn("[Session Init Warning]", error);
        setStoredToken(null);
        resetUserWorkspaceState();
        showAuthView("login", error.message || "Please sign in to continue.", "error");
    }
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeApp);
} else {
    initializeApp();
}
