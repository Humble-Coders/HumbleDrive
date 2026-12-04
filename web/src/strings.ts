/**
 * Every user-facing string in the app.
 *
 * Not an i18n library — English only, no locale files (manager's decision,
 * ticket 3). The benefit being bought is that ticket 15's error-copy sweep is
 * one file to read rather than a hunt, and tone stays consistent because it is
 * all visible at once.
 *
 * CLAUDE.md: no user-facing string literal may live in a component.
 */

export const strings = {
  app: {
    name: "Humble Drive",
    tagline: "Consignment dispatch",
  },

  nav: {
    overview: "Overview",
    drivers: "Drivers",
    plan: "Plan a run",
    trips: "Trips",
    tracker: "Live tracker",
    signOut: "Sign out",
    menu: "Menu",
    menuOpenLabel: "Open navigation",
    menuCloseLabel: "Close navigation",
    skipToContent: "Skip to content",
  },

  login: {
    // The left panel exists to say what this is to someone who has never seen
    // it — a supervisor opening a link, or a panel watching a demo.
    pitch: "Plan the journey. Watch it happen.",
    pitchBody:
      "One place to plan a run, brief the driver, and see how the day actually went.",
    point1: "Compare real routes before you commit",
    point1Body: "Live driving times, so a plan reflects the road rather than a guess.",
    point2: "Brief the driver in one message",
    point2Body: "A single-use code opens the whole run on their phone. No accounts, no passwords.",
    point3: "Rest stops are part of the plan",
    point3Body: "Breaks carry a planned duration, so the day adds up honestly.",

    title: "Sign in",
    subtitle: "Supervisor access only.",
    email: "Email",
    password: "Password",
    submit: "Sign in",
    submitting: "Signing in…",
    forgot: "Forgot your password?",
    resetSent: "If that address has an account, a reset link is on its way.",
    resetTitle: "Reset your password",
    resetSubmit: "Send reset link",
    backToSignIn: "Back to sign in",
    // Wrong credentials. Deliberately does not say which field was wrong.
    badCredentials: "That email and password don't match. Please try again.",
    // Authenticated, but not a supervisor. Not their fault, so the copy
    // doesn't blame them (ticket 3).
    notSupervisor:
      "This account isn't set up for Humble Drive. Ask your manager to add it, then sign in again.",
    checking: "Checking your access…",
  },

  /** Server errors return their own `message`; these are the fallbacks when a
   *  request fails before one arrives. Every code from PRD §4.7 is here,
   *  including ones no screen shows yet — a later ticket should find the copy
   *  written rather than invent it inline. */
  errors: {
    unauthorized: "Please sign in again to continue.",
    not_admin: "This account isn't set up for Humble Drive.",
    driver_inactive: "That driver is inactive. Reactivate them, or choose someone else.",
    driver_busy: "That driver is already on a run.",
    not_found: "We couldn't find that. It may have been removed.",
    invalid_transition: "This run has already moved on. Refresh to see where it is now.",
    places_failed: "We couldn't reach the address lookup just now. Please try again in a moment.",
    routes_failed: "We couldn't work out a route just now. Please try again in a moment.",
    email_failed: "The run was saved, but the code didn't send. Use Resend to try again.",
    bad_request: "That request didn't look right. Please check it and try again.",
    internal_error: "Something went wrong on our side. Please try again in a moment.",
    offline: "You appear to be offline. Check your connection and try again.",
    unknown: "Something went wrong. Please try again.",
  },

  assistant: {
    launcher: "AI Assistant",
    launcherLabel: "Open Humble Drive AI Assistant",
    title: "Humble Drive AI",
    subtitle: "Supervisor assistant · read-only",
    close: "Close assistant",
    closeBackdrop: "Close AI assistant",
    emptyTitle: "How can I help you today?",
    emptyBody: "Ask about your drivers, trips, break stops and GPS trackers. I read live fleet data and can't change anything.",
    suggestionsLabel: "Try asking",
    suggestions: [
      "Which trips are active right now?",
      "Where is ESP32 tracker 1?",
      "Which drivers are free?",
      "Give me a fleet summary.",
    ],
    you: "You",
    ai: "Humble Drive AI",
    thinking: "Checking the fleet data…",
    placeholder: "Ask your fleet assistant…",
    inputLabel: "Question for the AI assistant",
    send: "Send",
    sending: "Thinking…",
    clear: "New chat",
    retry: "Try again",
    footnote: "Answers come from live fleet data. Double-check anything important.",
  },

  common: {
    loading: "Loading…",
    retry: "Try again",
    cancel: "Cancel",
    save: "Save",
    saving: "Saving…",
    close: "Close",
  },

  dashboard: {
    title: "Fleet overview",
    description: "Everything happening right now, and what came before it.",
    onTheRoad: "On the road",
    awaitingStart: "Awaiting start",
    activeDrivers: "Active drivers",
    completedRuns: "Completed",
    movingNow: "Being driven now",
    noneMoving: "Nothing moving",
    codeSentHint: "Code sent, not started",
    deliveredHint: "All time",
    recent: "Recent runs",
    viewAll: "View all",
    quickPlan: "Plan a run",
    quickDrivers: "Manage drivers",
    nothingLive: "No runs in progress",
    nothingLiveBody: "When a driver starts a run it appears here.",
    firstRun: "Plan your first run",
    firstRunBody: "Pick a route, add the driver's break stops, and send them a code.",
  },

  drivers: {
    title: "Drivers",
    description: "The people you can assign runs to. Drivers never sign in — they get a code by email.",
    add: "Add driver",
    edit: "Edit",
    filter: "Search drivers",
    filterPlaceholder: "Name, email or phone",
    name: "Name",
    email: "Email",
    phone: "Phone",
    phoneHint: "10-digit Indian mobile. Spaces and +91 are fine.",
    status: "Status",
    currentRun: "Current run",
    actions: "Actions",
    active: "Active",
    inactive: "Inactive",
    free: "Free",
    deactivate: "Deactivate",
    reactivate: "Reactivate",
    addTitle: "Add a driver",
    editTitle: "Edit driver",
    // Editing an email is allowed at any time, but a pending code went to the
    // old address, so the supervisor has to know a resend is needed.
    emailChangeWarning:
      "This driver has a code waiting. Changing their email means the code they were sent no longer reaches them — resend it from the trip.",
    deactivateTitle: "Deactivate this driver?",
    deactivateBody:
      "They stay in the list and keep their history, but you won't be able to assign them new runs.",
    // There is no delete, anywhere. Trips reference drivers and a completed run
    // has to keep naming who drove it.
    empty: "No drivers yet",
    emptyBody: "Add the first driver and they'll be available when you plan a run.",
    noMatches: "No drivers match your search",
    noMatchesBody: "Try a different name, email or phone number.",
    clearFilter: "Clear search",
  },

  plan: {
    title: "Plan a run",
    step1: "Where to and from",
    step2: "Choose a route",
    step3: "Add break stops",
    step4: "Consignment and driver",
    stepShort1: "Route",
    stepShort2: "Options",
    stepShort3: "Breaks",
    stepShort4: "Assign",
    fastest: "Fastest",
    emptyRouteTitle: "Pick where the run starts and ends",
    emptyRouteBody: "Search for both places and we'll fetch driving routes between them.",
    // Placing start/end by clicking the map. A pin has no Google place, so it
    // is named by its coordinates (no Geocoding on the browser key).
    pinSetStart: "Set start on map",
    pinSetEnd: "Set end on map",
    pinHintStart: "Click the map where the run starts.",
    pinHintEnd: "Click the map where the run ends.",
    pinHintIdle: "Search above, or set the start and end on the map. Drag a pin to adjust it.",
    pinName: "Dropped pin",
    pinAddress: "Placed on the map",
    pinStartLabel: "A",
    pinEndLabel: "B",
    stepOf: "Step",
    next: "Next",
    back: "Back",

    origin: "Starting from",
    destination: "Going to",
    searchPlaceholder: "Search for a place in India",
    noMatches: "No matches",
    searching: "Searching…",

    routesTitle: "Routes",
    routesHint: "Pick the corridor you want. You'll add break stops next.",
    selected: "Selected",
    // Adding a stop means Google can no longer return alternatives, so the
    // cards collapse. Said plainly, because a supervisor should never wonder
    // where their options went.
    refinedNotice:
      "Stops refine the route you chose. Alternatives aren't available once a run has stops — remove them all to compare routes again.",
    noRoutes: "No routes found between those places.",

    stopsTitle: "Break stops",
    stopsHint: "Rest, food and fuel stops for the driver. Nothing is dropped off here.",
    addStop: "Add stop",
    stopType: "Type",
    stopMinutes: "Planned minutes",
    moveUp: "Move up",
    moveDown: "Move down",
    remove: "Remove",
    noStops: "No stops yet. A run without breaks is fine.",
    maxStops: "A run can have at most 10 stops.",
    typeBreak: "Rest",
    typeFood: "Food",
    typeFuel: "Fuel",
    typeOther: "Other",

    driveTime: "Drive time",
    breakTime: "Break time",
    totalTime: "Total run time",
    // Short form for the compact three-across tiles, where the full label wraps.
    totalShort: "Total",

    consignmentTitle: "Consignment",
    ref: "Reference",
    description: "Description",
    weight: "Weight (kg)",
    receiverName: "Receiver name",
    receiverPhone: "Receiver phone",
    driver: "Driver",
    chooseDriver: "Choose a driver",
    noFreeDrivers: "Every driver is either inactive or already on a run.",
    summaryTitle: "Before you send",
    send: "Assign and send code",
    sending: "Creating the run…",
    createdTitle: "Run created",
    createdBody: "The code is on its way to the driver.",
    createdNoEmail:
      "The run was created, but the code didn't send. Open it from Trips and use Resend.",
    planAnother: "Plan another run",
    viewTrips: "Go to Trips",
    openTrip: "Open this trip",
  },

  map: {
    // The browser key is a separate, render-only Google key. Until it exists
    // the route is fully described in text beside where the map will be.
    unavailable: "Map not available yet",
    unavailableBody:
      "The map needs a Google Maps browser key. Everything about the route is listed here in the meantime.",
  },

  trips: {
    title: "Trips",
    description: "Every run, live ones first.",
    filterStatus: "Status",
    all: "All",
    pending: "Awaiting start",
    active: "On the road",
    completed: "Delivered",
    cancelled: "Cancelled",
    driver: "Driver",
    route: "Route",
    planned: "Planned",
    stops: "Stops",
    created: "Created",
    code: "Code",
    codeSent: "Sent",
    codeNotSent: "Not sent",
    empty: "No runs yet",
    emptyBody: "Plan a run and it will appear here.",
    noMatches: "No runs match these filters",
    noMatchesBody: "Try widening the status or driver filter.",
    clearFilters: "Clear filters",
    planRun: "Plan a run",
    showing: "Showing",
    of: "of",
    prev: "Previous",
    next: "Next",

    detailTitle: "Run",
    consignment: "Consignment",
    receiver: "Receiver",
    resend: "Resend code",
    resendTitle: "Send a new code?",
    // A resend mints a fresh code and kills the old one. Said plainly, because
    // a supervisor who does not realise will wonder why the first stopped.
    resendBody:
      "A new code is generated and emailed. The code they were sent before stops working immediately.",
    resendDone: "A new code is on its way.",
    resendFailed: "The new code didn't send. Try again in a moment.",
    cancelRun: "Cancel run",
    cancelTitle: "Cancel this run?",
    cancelPendingBody: "Nobody has started it, so nothing is lost. The driver's code stops working.",
    // Cancelling an active run stops someone who is currently driving.
    cancelActiveBody:
      "This driver is on the road right now. They'll be told the run is cancelled. Say why — it goes on the record.",
    cancelReason: "Reason",
    cancelReasonRequired: "A reason is required when the driver is already on the road.",
    cancelledOn: "Cancelled",
    // Tracking is ticket 13; an unexplained blank panel reads as a bug.
    trackingSoon: "Live tracking and the recorded trail arrive in ticket 13.",
    notFound: "That run doesn't exist",
    notFoundBody: "It may have been removed, or the link may be wrong.",
    backToTrips: "Back to Trips",
  },

  tracker: {
    // Hardware GPS trackers (PRD D-44). A demo audience reads this screen, so
    // every state says what is happening in words, not just a coloured dot.
    title: "Live tracker",
    description: "Where each GPS tracker is right now. Updates every few seconds.",
    emptyTitle: "No trackers yet",
    emptyBody: "Once a GPS tracker is registered, it shows up here.",
    statusLive: "Live",
    statusWaiting: "Connected, waiting for GPS",
    statusCatchingUp: "Sending saved positions",
    statusOffline: "Offline",
    statusNever: "Never connected",
    statusRevoked: "Switched off",
    lastFix: "Last position",
    lastSeen: "Last check-in",
    speed: "Speed",
    satellites: "Satellites",
    hdop: "Accuracy (HDOP)",
    coordinates: "Coordinates",
    hardwareId: "Device ID",
    openInMaps: "Open in Google Maps",
    noFixTitle: "No position yet",
    noFixBody:
      "The tracker is online but hasn't got a GPS fix. It needs a clear view of the sky, and the first fix can take a few minutes.",
    neverBody: "This tracker hasn't connected yet. Check it is powered on and has Wi-Fi.",
    refreshFailed: "Couldn't refresh just now. Retrying automatically.",
    mapLabel: "Map showing where the tracker is right now",
    justNow: "just now",
    agoSuffix: "ago",
    kmh: "km/h",
    viewLabel: "Map style",
    viewMap: "Map",
    viewSatellite: "Satellite",
    recentre: "Re-centre on tracker",
    updated: "Updated",
    copy: "Copy",
    copied: "Copied",
    signal: "GPS signal",
    signalStrong: "Strong",
    signalFair: "Fair",
    signalWeak: "Weak",
    accuracy: "Accuracy (approx.)",
    accuracyApprox: "about ±{m} m",
    accuracyNote:
      "The shaded circle is a rough estimate (from HDOP) of how far off the position could be, not an exact measurement.",
    hdopShort: "HDOP",
    staleNote: "This is the last known position. The tracker hasn't sent a fresh one recently.",
  },

  placeholder: {
    // Stub pages name the ticket that fills them, so an empty screen reads as
    // "not built yet" rather than "broken".
    drivers: "Driver management arrives in ticket 5.",
    plan: "The planning wizard arrives in ticket 6.",
    trips: "The trips dashboard arrives in ticket 8.",
    tripDetail: "Trip detail arrives in ticket 8.",
    comingSoon: "Not built yet",
  },

  notFound: {
    title: "Page not found",
    body: "That page doesn't exist. It may have moved, or the link may be wrong.",
    back: "Go to Trips",
  },

  driverCode: {
    // Shown once, right after the code is created or resent. It is also
    // emailed; the server never shows it again after this response.
    label: "Driver code",
    hint: "Also emailed to the driver. They type it into the app.",
    copy: "Copy",
    copied: "Copied",
  },

  monitor: {
    popupWarning: "Alert",
    popupInfo: "Update",
    popupDismiss: "Dismiss",
    testAlert: "Test alert sound",
    testAlertTitle: "Test alert",
    testAlertDetail: "This is what an alert looks and sounds like. Turn the volume up.",
    title: "Live monitoring",
    intro: "Pick the tracker in this vehicle and start monitoring. Alerts appear here while this page is open.",
    trackerLabel: "Tracker",
    trackerPlaceholder: "Choose a tracker",
    noTrackers: "No trackers found. Add one on the Live tracker page.",
    start: "Start monitoring",
    stop: "Stop monitoring",
    reset: "Reset",
    resetConfirm: "Clear the recorded path and alerts for this trip?",
    simulate: "Simulate drive (demo)",
    simulating: "Simulating…",
    simulateHint: "Demo only: plays a fake drive along the planned route. It is kept separate from real tracker data.",
    modeLive: "Monitoring",
    modeDemo: "Demo drive",
    since: "since",
    statusTracker: "Tracker",
    statusRoute: "From route",
    statusSignal: "Signal",
    live: "Live",
    lastFix: "Last fix",
    noFix: "No fix yet",
    justNow: "just now",
    agoSuffix: "ago",
    alertsTitle: "Alerts",
    noAlerts: "No alerts yet. Anything unusual on the run will show up here.",
    loadFailed: "Couldn't reach the trackers. Retrying in a few seconds.",
    mapLabel: "Map of the planned route and the driver's path",
    offRouteTitle: "Driver left the planned route",
    offRouteDetail: (m: number) => `About ${m} m from the planned route.`,
    backOnRouteTitle: "Back on route",
    backOnRouteDetail: "The driver has rejoined the planned route.",
    stoppedTitle: "Stopped on the road for over 60 seconds",
    stoppedDetail: "Not at a planned stop or the destination.",
    missedBreakTitle: (name: string) => `Missed break at ${name}`,
    missedBreakDetail: (s: number) => `Drove past with only ${s} s nearby.`,
    breakTakenTitle: (name: string, s: number) => `Break taken at ${name} (${s} s)`,
    breakTakenDetail: "The driver stopped at this planned break.",
    arrivedTitle: "Arrived at destination",
    arrivedDetail: "The driver is within 80 m of the destination.",
    deliveryPhoto: "Delivery photo",
    deliveryPhotoAlt: "Photo taken by the driver at delivery",
  },
} as const;
