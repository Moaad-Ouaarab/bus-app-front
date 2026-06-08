const BACKEND_URL = globalThis.BACKEND_URL;

document.addEventListener('DOMContentLoaded', () => {
    BusApp.initTooltips();
    BusApp.initNavbarUserMenu();
});

const MIN_SPEED_THRESHOLD = 9; // Km/h

let isReporting = false;
let watchId = null;
let currentRouteName = null;
let isLocked = false; // "Role Finished" state
let reportCount = 0;

const ui = {
    btn: document.getElementById('mainBtn'),
    btnText: document.getElementById('btnText'),
    btnSub: document.getElementById('btnSubText'),
    title: document.getElementById('statusTitle'),
    desc: document.getElementById('statusDesc'),
    icon: document.getElementById('statusIcon'),
    iconI: document.getElementById('statusIconI'),
    badge: document.getElementById('routeBadge'),
    speed: document.getElementById('speedVal'),
    station: document.getElementById('stationVal'),
    debug: document.getElementById('debugInfo'),
    modal: new bootstrap.Modal(document.getElementById('routeModal'))
};

function toggleReporting() {
    if (isReporting) stopReporting();
    else startReporting();
}

window.addEventListener('load', async () => {
    const allowed = await BusApp.requireAuthenticatedUser('Please login to access the report page.');
    if (allowed) {
        ui.debug.innerText = 'Authenticated';
    }
});

function startReporting() {
    if (!navigator.geolocation) return alert("No GPS support");

    // UI Initial Search State
    ui.title.innerText = "Searching...";
    ui.desc.innerText = "Locating nearby buses...";
    ui.btn.classList.add('searching');
    ui.btnText.innerText = "Scanning...";

    watchId = navigator.geolocation.watchPosition(
        handlePositionSuccess,
        handlePositionError,
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );

    isReporting = true;
    ui.icon.classList.remove('error');
    ui.icon.classList.add('active');
}

function stopReporting() {
    if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
    }
    isReporting = false;
    currentRouteName = null;
    isLocked = false;
    reportCount = 0;

    // Reset UI
    ui.btn.className = 'btn-report'; // Remove all special classes
    ui.btnText.innerText = "START";
    ui.btnSub.innerText = "";
    ui.title.innerText = "Ready";
    ui.desc.innerText = "Click Start inside the bus";
    ui.icon.classList.remove('active');
    ui.iconI.className = "bi bi-bus-front";
    ui.badge.classList.add('d-none');
    ui.speed.innerText = "0.0";
    ui.station.innerText = "--";
    ui.debug.innerText = "GPS Inactive";
}

async function handlePositionSuccess(pos) {
    const coords = pos.coords;
    const speedKmh = (coords.speed || 0) * 3.6;

    ui.speed.innerText = speedKmh.toFixed(1);
    ui.debug.innerText = `GPS Active • Upd: ${++reportCount}`;

    // Logic: Only send heading if moving
    let headingToSend = null;
    if (speedKmh > MIN_SPEED_THRESHOLD) {
        headingToSend = coords.heading;
        if (isLocked) ui.desc.innerText = "Direction Locked - Moving";
    } else if (isLocked) ui.desc.innerText = "Stationary - Waiting for movement";

    const payload = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        speed: coords.speed,
        heading: headingToSend,
        routeName: currentRouteName
    };

    try {
        const response = await fetch(`${BACKEND_URL}/api/checkin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await response.json();

        if (!data.success) {
            if (data.ambiguous && data.candidateNames) {
                // Case: AMBIGUOUS (Multiple Routes)
                if (!currentRouteName) {
                    showSelectionModal(data.candidateNames);
                    ui.title.innerText = "Multiple Routes";
                    ui.desc.innerText = "Please select one";
                }
            } else {
                // Case: NO ROUTE FOUND -> STOP IMMEDIATELY
                stopReporting();
                alert(data.message || "No bus route found at this location.");
                ui.title.innerText = "No Route";
                ui.icon.classList.add('error');
            }
        } else if (data.ambiguous) {
            // Case: Single Route but 2 directions
            lockreporterRole();

        } else {
            // Case: SUCCESS (Single Route or Direction Fixed)
            handleServerSuccess(data);
        }

    } catch (err) {
        console.error("API Error", err);
        ui.debug.innerText = "Connection Error!";
    }
}

function handlePositionError(err) {
    ui.title.innerText = "GPS Error";
    ui.icon.classList.add('error');
}

function handleServerSuccess(data) {
    // Lock the route name
    if (!currentRouteName) {
        currentRouteName = data.matchedRouteName;
        lockReporterRole(); // Change UI to "Finished" state
    }

    // Update info
    ui.badge.innerText = currentRouteName;
    ui.badge.classList.remove('d-none');
    ui.badge.classList.remove('bg-secondary');
    ui.badge.classList.add('bg-primary');

    // Station Logic
    if (data.currentStationName) {
        ui.station.innerText = data.currentStationName.replace("Station", "").trim();
        ui.station.style.color = "var(--casa-green)";
    } else {
        ui.station.innerText = "In Transit";
        ui.station.style.color = "var(--casa-dark)";
    }
}

// --- KEY LOGIC: Change UI when Setup is Done ---
function lockReporterRole() {
    if (isLocked) return;
    isLocked = true;

    // Visual feedback: "Your job is done, just sit back"
    ui.btn.classList.remove('searching');
    ui.btn.classList.add('locked'); // Turns Green
    ui.btnText.innerText = "ON BUS";
    ui.btnSub.innerText = "Tracking Active";

    ui.title.innerText = "You're all set!";
    ui.desc.innerText = "Thanks for reporting.";
    ui.iconI.className = "bi bi-check-lg"; // Checkmark icon
}

function showSelectionModal(candidates) {
    const container = document.getElementById('routeOptions');
    container.innerHTML = '';

    candidates.forEach(name => {
        const btn = document.createElement('button');
        btn.className = 'btn btn-outline-dark btn-lg py-3 fw-bold';
        btn.innerText = name;
        btn.onclick = () => {
            currentRouteName = name;
            ui.modal.hide();
            lockReporterRole(); // Immediately lock UI
            // Next GPS loop sends name automatically
        };
        container.appendChild(btn);
    });

    ui.modal.show();
}