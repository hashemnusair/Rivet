import { plural } from "../../dictionary";

export const setup = {
  stepDone: "Step marked as done.",
  memberSetup: "Finish setting up your member account",
  finishStarted: "Finish getting started",
  continueSetup: "Continue setup",
  hide: "Hide",
  progress: "Progress",
  startOver: "Start over",
  recommended: "Recommended",
  markDone: "Mark as done",
  remindersOn: "Reminders are on for this device.",
  remindersOff: "Reminders are off for that device.",
  installFailed: "Could not install RIVET. Use Add to Home Screen in your browser menu instead.",
  permissionNotGranted: "Reminders are still off. You can turn them on later in your browser settings.",
  pushFailed: "Reminders could not be turned on. Check your browser's notification settings and try again.",
  pushDenied: "Your browser blocks notifications from RIVET. Allow them in your browser settings to get reminders.",
  reminders: "Reminders",
  canInstall: "You can install RIVET on this device.",
  installHint: "Use Add to Home Screen in your browser menu.",
  install: "Install RIVET",
  enableDevice: "Turn on for this device",
  reminderDevices: "Devices with reminders",
  disable: "Turn off",
  getGymReady: "Get your gym ready",
  learnRivet: "Learn how to use RIVET",
  ownerGuideDescription: "Finish the required steps first. Optional steps can wait. You can stop and come back any time.",
  staffGuideDescription: "What your role can do, how to find things, and how to handle money and access.",
  staffMember: "Staff member",
  access: "Your access",
  roleHint: "This is what your account can do. If your job changes, ask the owner or a manager to change your role.",
  openProfile: "Open my profile",
  loadingRole: "Loading what your role can do. Refresh the page if nothing appears.",
  navigation: "Finding your way",
  navigationTitle: "Use the menu to move around, and search when you know what you need",
  navigationDescription: "Use the menu to move between pages. To record work for a member, open their page. Their timeline keeps calls, visits, memberships, payments and staff actions together.",
  searchTitle: "Find a member, receipt, or page",
  checkBranch: "Check the branch first",
  checkBranchDescription: "Check the branch and filters before you save. If you change branch, make sure the member or payment belongs to that branch.",
  moneyAccess: "Money and access",
  reasonTitle: "Give a clear reason when you change money or access",
  reasonDescription: "Take extra care with discounts, refunds, cancelled payments and freezes. Also take care with membership date changes, letting someone in anyway, cash differences and access changes. Check the request first. Give a clear reason when asked. Never use another person's account.",
  changesAudited: "Each of these changes is saved with your name and your reason.",
  openAudit: "Open activity log",
  managerAudit: "Managers can check them in the activity log.",
  providerUnavailable: "Email provider delivery is not configured yet.",
  memberEmailNotice: {
    title: "Members are not getting emails yet",
    body: "Receipts, renewal reminders and trial mail are held until you choose which ones to send. Nothing is on until you save your choice.",
    action: "Choose member emails",
  },
  ownerSetup: "Finish setting up {gym}",
  yourGym: "your gym",
  stepsDone: "{done} of {total} steps done",
  percentReady: "{percent}% ready",
  requiredDone: "{done} of {total} required steps done. Optional steps can wait.",
  signedInRole: "You are signed in as {role}",
  deviceBrowser: "{platform} browser",
  device: "Device",
  offline: "You're offline",
  reconnect: "Reconnect to open RIVET",
  offlineDescription: "Your membership, payments and entry code need an internet connection. Your entry code does not work offline.",
  devicesOn: plural({"zero": "Reminders are on for {count} devices. You can turn them off at any time.", "one": "Reminders are on for {count} device. You can turn them off at any time.", "two": "Reminders are on for {count} devices. You can turn them off at any time.", "few": "Reminders are on for {count} devices. You can turn them off at any time.", "many": "Reminders are on for {count} devices. You can turn them off at any time.", "other": "Reminders are on for {count} devices. You can turn them off at any time."}),
  accessNeeded: "{task} needs the “{permission}” access. Ask the owner if you need it.",
  changeSettings: "Changing gym settings",
  changeStaff: "Changing staff and roles",
  changePublicPage: "Changing the public gym page",
  changeChecklists: "Changing daily checklists",
  rolesDescription: "What each role can do. The owner always has full access. Staff get changes the next time they sign in.",
  accessUpdated: "Access updated.",
  accessUpdateFailed: "Could not update access.",
  rolesTitle: "Roles & access",
  accessByRole: "Access by role",
  roleToEdit: "Role to edit",
  chooseRole: "Choose a role",
  eachRole: "What each role can do",
  accessHint: "Tick a box to give a role that access. Each change saves right away.",
  accessColumn: "Access",
  roleOwner: "Full access to every branch, setting and report.",
  roleManager: "Operational control: sales, finance, reconciliation, audit.",
  roleSalesperson: "Leads, pipeline, member sales and collections within limits.",
  roleReceptionist: "Front desk: lookup, add members, check-in, collect, open/close own shift.",
  roleTrainer: "Read-only member directory for coaching context.",
  searchPress: "Press",
  searchMac: "on a Mac or",
  searchWindows: "on Windows. Then type a name, phone number, receipt number, page or action.",
  manifestName: "RIVET Member",
  manifestDescription: "Your RIVET memberships, entry passes, visits, and gym discovery.",
  myMemberships: "My memberships",
  memberships: "Memberships",
  entryQr: "Entry QR",
  paymentsReceipts: "Payments and receipts",
  payments: "Payments",
  personalTraining: "Personal training",
  ptShort: "PT",
  app: {
    reminderTitle: "Add RIVET to your home screen",
    reminderBody: "Open your membership and entry QR in one tap.",
    add: "Add",
    showMe: "Show me how",
    notNow: "Not now",
    menuItem: "Add to home screen",
    addToHomeScreen: "Add to home screen",
    guideTitle: "Add RIVET to your home screen",
    guideDescription: "RIVET then opens like an app, straight to your membership.",
    phoneChoice: "Your phone",
    iphone: "iPhone",
    android: "Android",
    steps: "Steps",
    oneTap: "Your phone can add RIVET in one tap.",
    orByHand: "Or do it from the browser menu:",
    iosShareTitle: "Tap the Share button",
    iosShareSafari: "It is at the bottom of Safari. On newer iPhones, tap ••• first, then Share.",
    iosShareOther: "It is next to the address bar. In some browsers it is inside the ••• menu.",
    iosAddTitle: "Tap Add to Home Screen",
    iosAddDetail: "Scroll down the list to find it. If you don't see it, tap More at the end of the list.",
    iosConfirmTitle: "Tap Add",
    iosConfirmDetail: "If you see Open as Web App, leave it on. The RIVET icon then appears on your home screen.",
    androidMenuTitle: "Tap the menu button",
    androidMenuDetail: "In Chrome it is ⋮ at the top right. In Samsung Internet it is ≡ at the bottom.",
    androidAddTitle: "Tap Add to home screen",
    androidAddDetail: "Some phones call it Install app. In Samsung Internet, tap Add page to, then Home screen.",
    androidConfirmTitle: "Tap Install",
    androidConfirmDetail: "If your phone asks, choose Install, not Create shortcut. The RIVET icon then appears on your home screen.",
    inAppTitle: "Open this page in your browser first",
    inAppDetail: "Apps like Instagram, Facebook and TikTok can't add RIVET to your home screen. Tap ••• or ⋮ at the top, then Open in browser.",
    inAppThen: "Then follow the steps for your phone.",
    copyLink: "Copy link",
    linkCopied: "Link copied. Paste it in Safari or Chrome.",
    computerTitle: "Open RIVET on your phone",
    computerDetail: "Point your phone's camera at this code. Then follow the steps below on your phone.",
    computerInstall: "Add to this computer",
    qrLabel: "QR code that opens RIVET on your phone",
    alreadyAdded: "I already added it",
    remindersStopped: "OK. We won't remind you again on this browser.",
    installed: "RIVET is on your home screen.",
  },
  publicPage: {
    title: "Set up your public page",
    intro: "Your gym is not visible to the public until you publish this page. Add a cover picture or logo, your gym's public name and a short description. Check the preview, then press Publish. You can change it later in Settings.",
    later: "Do this later",
    laterNote: "If you skip this step, your gym stays hidden from the public. Your setup list keeps this step open.",
    publishedTitle: "Your public page is published",
    publishedBody: "People can now find your gym. RIVET checks later changes before they go live.",
    continue: "Back to your setup list",
    needPicture: "Add a cover picture or a logo first.",
  },
  tasks: {
  "member_profile": {
    "title": "Complete your profile",
    "description": "Add your contact and emergency details so your gyms can support you."
  },
  "member_memberships": {
    "title": "Open My Gyms",
    "description": "Review your membership, balance, branch, and validity dates."
  },
  "member_entry": {
    "title": "Learn the entry QR",
    "description": "See how to create a short-lived front-desk entry pass."
  },
  "member_finance": {
    "title": "Find payments and receipts",
    "description": "Know where balances, refunds, and printable receipts live."
  },
  "member_find_gym": {
    "title": "Find a gym",
    "description": "Browse gyms and book a free trial."
  },
  "member_install": {
    "title": "Install RIVET",
    "description": "Add the member app to your home screen for quicker access."
  },
  "owner_identity": {
    "title": "Confirm organization identity",
    "description": "Review the gym name, timezone, currency, and receipt identity."
  },
  "owner_branch": {
    "title": "Configure your first branch",
    "description": "Set the branch address and operating hours used by reception."
  },
  "owner_payments": {
    "title": "Configure payments and receipts",
    "description": "Enable accepted methods and review receipt numbering."
  },
  "owner_plan": {
    "title": "Create a membership plan",
    "description": "Publish at least one plan the sales team can sell."
  },
  "owner_staff": {
    "title": "Invite your team",
    "description": "Add managers, sales, reception, or trainers with the right scope."
  },
  "owner_members": {
    "title": "Add or import members",
    "description": "Start with CSV import or create the first live member."
  },
  "owner_reception": {
    "title": "Prepare reception",
    "description": "Open a first shift and verify the front-desk workflow."
  },
  "owner_public_profile": {
    "title": "Set up your public page",
    "description": "Your gym is not shown to the public until you publish this page."
  },
  "owner_provider": {
    "title": "Choose which member emails to send",
    "description": "Receipts, renewal reminders and trial mail reach members only after you choose which to send. Nothing is switched on for you."
  },
  "staff_navigation": {
    "title": "Learn navigation and search",
    "description": "Use the sidebar and ⌘K search to move without losing your place."
  },
  "staff_member": {
    "title": "Open a member record",
    "description": "Find the timeline, membership, payment, and follow-up actions."
  },
  "staff_tasks": {
    "title": "Find your follow-up queue",
    "description": "Review overdue and upcoming work assigned to you."
  },
  "staff_reception": {
    "title": "Practice the front desk",
    "description": "Learn check-in and cash-shift rules for your branch."
  },
  "staff_training": {
    "title": "Learn your PT workspace",
    "description": "Review your schedule, member bookings, and package credits."
  },
  "staff_audit": {
    "title": "Review accountability tools",
    "description": "Find approvals and immutable records for sensitive actions."
  },
  "staff_security": {
    "title": "Review safe handling",
    "description": "Know why sensitive changes require reasons and leave audit events."
  },
  "staff_role": {
    "title": "Understand your role",
    "description": "Review what the {role} role can see and change."
  }
},
};
