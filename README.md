# True Vector v4.2d BETA

This experimental ground-test release improves automatic waypoint handoff and the MAIN and ILS / GS displays.

- **Waypoint handoff** checks whether two recent fixes passed within 180 m of the active waypoint, including a pass between fixes. It retains recent closest-approach evidence for up to 15 seconds so a delayed track direction can still confirm the handoff. When both waypoint arrows are available, the app advances after a close pass once the arrows differ by more than 120° and the GPS track is generally toward the following waypoint. It also checks that distance is growing from the closest approach and that movement exceeds reported horizontal uncertainty. Outside the two-arrow display range it falls back to the previous track-relative check. Manual Back and Fwd remain available.
- **ILS / GS** has larger, MAIN-style pointers, bigger dotted-bar labels and slightly larger GPS altitude and distance readouts.
- **PAPI reference** shows an experimental “Path: 950ft” style value in larger type on both screens, rounded to the nearest 10 ft and refreshed about every 2.5 seconds when the existing profile is available and GPS confidence is adequate. The value comes from the same profile as the lights and can rise on a climbing leg.
- **GPS VSI** is a small dial at the upper left of the rose with a lightly smoothed GPS vertical-speed estimate and a numeric feet-per-minute readout. It uses the left half of the dial. Zero is at 9 o’clock, and the ticks marked 5 represent 500 fpm climb at 10:30 and 500 fpm descent at 7:30. The needle flashes red beyond ±950 fpm, and the numeric rate sits at the upper right. The reading clears after GPS interruption or when usable altitude data runs out.
- **MAIN targets** use yellow for intermediate waypoints and red for the destination.

The MAP BETA notice has its own line above Back and Fwd. The release includes a dark compass rose Home Screen icon and a dedicated Apple touch icon.

All 17 automated tests passed, including two Chromium scenarios. Aircraft and physical iPhone testing were outside this run. GPS-derived indications remain experimental. Browser altitude uses the WGS84 ellipsoid and can differ from the stored waypoint elevation datum. Use this release for ground testing only.

For GitHub Pages, extract the ZIP and upload the eight web app files to the folder containing your existing index.html. The included [v4.0h source review](RELEASE-NOTES.md) describes the earlier library and recording changes.

## Previous versions

# v4.0g layout preview

Cosmetic and screen navigation changes only. Existing v4.0f deviation, confidence and sequencing logic intentionally unchanged pending review. Not for flight navigation.

# True Vector v4.0c — BETA / UNTESTED
Replace the existing GitHub Pages files with the contents of this folder. Open over HTTPS and reload after the service worker updates. Start GPS. This is experimental, not for flight navigation or approach guidance.

Target form: enter coordinates (decimal or D:M:S with hemisphere), altitude in feet, then Set target. Add next target appends up to three. HERE fills the form from a fresh fix; confirm with Set or Add. Remember route stores a named route locally on this browser/device; Recall restores it. Browser storage can be cleared. Next manually overrides experimental automatic sequencing, which requires a close pass and movement away; it may miss a waypoint or advance incorrectly.

UK waypoint lookup requires a user-supplied verified AIRAC export converted to JSON array of records with name, lat, lon (decimal degrees). No AIRAC data is bundled and no automatic cycle updates are implemented. Duplicate names are rejected. Enter altitude manually. Do not use unverified coordinates.

what3words lookup requires internet and your own API key, entered each session. The key is sent directly to what3words and not stored by this app; browser-side keys are not secret. Exact addresses are globally unique; non-GB results require confirmation. Provider access/CORS and API plan have not been tested.

Track arrow is relative to GPS course over ground, not phone orientation; it is hidden without sufficient movement. GS is speed over ground; closing speed is range rate. Wake lock depends on browser support and foreground visibility. PAPI-like lights are a geometric simulation, not runway PAPI guidance; GPS altitude datum and uncertainty can make them wrong. Default angle 3.5 degrees, flash threshold 400 ft absolute height difference. Settings are saved locally. Red indicates low confidence, not a certified integrity estimate.

Validation: JavaScript syntax checked only. No device, live GPS, API, flight or browser integration tests performed. Do not rely on this software for safety-critical use.

## v2.1 Lite Beta
Enter and save the destination first, then enter each preceding waypoint and tap Add next target. Entries are cleared after saving. Travel order is the reverse of entry order. Routes are automatically stored by destination name; the same name replaces the saved route. Recall restarts at the initial waypoint. The active route and leg persist in local browser storage, subject to browser retention. Existing v2.0 routes retain their travel order. Intermediate lights are experimental altitude-deviation indicators, not slope guidance: two white/two red within 20 ft of the entered altitude, three of one colour up to 50 ft, four beyond that. Destination lights retain the geometric slope setting. GPS altitude datum and accuracy limitations apply. Not for operational aviation use.

## v2.2 Lite Beta
Stored targets are imported from existing local routes on first launch. Select a target and Load / inspect to view full stored coordinates and altitude. Save target to library creates a reusable record; Update loaded target changes only the library record, not existing route snapshots. To use a revised target in a route, rebuild the route destination first, then preceding waypoints. Choose a saved route, review its travel order and activate it to restart at the first leg. Targets and routes persist in local storage on the same origin/device, subject to browser retention. GS, GPS altitude and true bearing enlarged. No live device or flight validation.

## V3.3 Lite
Separate Routes and Targets panels. Create or edit a route using stored targets, save it, then Use route to activate. Clear active route does not delete saved data. Delete saved route removes only the saved copy. Targets can be created, edited, used directly or deleted. HERE requires a name before populating the form; verify and save it. Routes retain independent target snapshots; edit a route to adopt updated targets. Editing a route can restore its historical target snapshots to the library. Existing local storage keys are retained. Beta: not flight navigation or approach guidance.

## v3.4 Lite (experimental)
Five targets; top GPS and manual leg controls; smaller arrow points towards the following target within 0.5 NM of an intermediate target. Search and natural sorting of saved lists. New coordinates truncated to five decimals; existing stored coordinates retained. Lights compare altitude with interpolated previous-to-active leg altitude, only within the leg and when both elevations and sensor confidence are available. Direct destination uses the existing selected angle. No first intermediate leg reference is assumed. Grey underline marks destination. Not operational guidance.

Paste RNP table: enter title, paste plain text, preview and verify, then save. Supports sequential IF/TF coordinate rows in the supplied layout; final unsupported path terminator is explicitly excluded. Missing altitude stays unknown; edit target and route after verifying source. Underlining/minimum constraints cannot be recovered from plain text. No missed approach or turn anticipation modelling. Secondary arrow is a bearing to the following point, not a prescribed turn. Not tested on an iPhone or against live GPS.

## v3.4a Lite
Destination lights always use the selected angle and destination elevation, even in multi-target routes. Two white/two red within 50 ft either side of the reference; grey underline. Intermediate lights use the previous-to-active leg interpolation, only within the leg and with good sensor confidence (combined reported accuracy <=10 m); yellow replaces red, with brackets and no underline. No previous waypoint or missing altitude means no intermediate lights. These are experimental indications, not operational guidance. Pointer text selection is disabled; iOS Undo Typing is a system feature and may still appear. On iPhone, Settings > Accessibility > Touch > Shake to Undo can disable shake-triggered prompts system-wide.

## v3.4b Lite
Route editor Remove buttons remove only the selected draft target, compacting the remaining slots in travel order. Removing the destination promotes the last remaining waypoint. Save commits; Use route activates the saved copy. The target library is unchanged. Intermediate lights now accept moderate or good combined reported GPS accuracy (up to 30 m), with a horizontal accuracy allowance at leg endpoints. No motion is required. Missing vertical accuracy, missing endpoint altitudes, stale fixes and absent previous waypoints still suppress lights. The slope note explains suppression. Final destination angle logic is unchanged. Experimental only; not for operational aviation use.

## v3.4c Lite
Optional route-specific final glide angle (1–10 degrees) in route editor and RNP import. Blank uses global default. Stored separately from legacy route arrays; activated route retains its angle until cleared or reactivated. Next track shows the initial true bearing from active waypoint to following waypoint, rounded to one degree, alongside the secondary arrow. Experimental only.

## v3.4d Lite
Destination lights use angular deviation from the selected glide angle, with exact 10 and 30 arcminute boundaries. Desired angles are clamped to 2.6–6 degrees, including legacy saved angles. Intermediate profile lights unchanged. Geometric GPS simulation only; no runway PAPI calibration or operational validation.

## v4.0a route overview
Hold VIEW below Fwd to display the active route in a north-up orthographic 3D schematic; release or move outside the button to return. Destination-centred range rings are fixed at 5, 10 and 15 NM. Vertical exaggeration is 4x before projection; heights are relative to destination elevation. Unknown heights are shown on the base plane and labelled unknown; no altitude is inferred. White marks the active target, cyan the destination, yellow the phone (red for stale fixes). Dashed ground projections and solid known-height legs are schematic straight connections, not procedure geometry. No terrain or obstacle data. Works offline and does not change stored routes. Keyboard: hold Space or Enter on VIEW. Experimental only; not for navigation.

The overview clips route lines at 15 NM, uses numbered markers with a top legend, and shows off-range phone and waypoint arrows with destination-relative range. The route summary shares the VIEW row.

## v4.0b
Fixed approximately 8 NM horizontal viewport; 2 NM rings through 10 NM clipped to the portrait map. Breadcrumbs are session-only, reset on route activation or clear, sampled at least 20 m apart with horizontal accuracy <=30 m, capped at 5000. North pointer uses GPS track, not compass heading. Intermediate lights are muted yellow, including the first leg with a level (0 degree) reference at target altitude. Final lights retain angular calibration. Angle labels show descent-positive profile angle. All indications remain experimental, not flight guidance.

## v4.0c
Coordinate entry supports hemisphere prefixes/suffixes, decimal degrees, decimal minutes, separated or compact DMS, and combined latitude/longitude pairs pasted into Latitude (split on leaving the field). Values retain five-decimal truncation. The overview uses a nominal 5.5 NM radius when a fresh phone position is within 5.5 NM of destination and the final leg is no longer than 5.5 NM; otherwise it fits all route waypoints and their projected heights, independently of phone position. Portrait layout may require extra margin. Off-screen phone marker and breadcrumbs retained. No live-device validation.

## v4.0d
Persistent GPS-derived ILS / GS simulation with To Main and Back/Fwd. Red final and yellow intermediate needles/scales; grey compass with white N. Lateral full scale is provisionally 2.5 degrees, final vertical 0.7 degrees, intermediate vertical 100 ft. Lateral indication unavailable without a defined previous waypoint; vertical can still display. Flags suppress unavailable or stale indications. Not radio ILS or operational guidance.

## v4.0e
Close-in 4 NM radius map, remaining legs and phone determine close mode; otherwise named routes fit route points only, direct targets fit phone. Hold VIEW for three seconds to latch; To Main closes. Dial uses activation GPS origin for first leg, labels deviation dots, shows GS and experimental average vertical rate to target in ft/min, rounded to the nearest 10 ft/min (e.g. -500 fpm) using measured closing speed. Positive is climb. Rate unavailable without reliable altitude and closing movement. Not flight guidance.

### v4.0e profile and overlay revision
Final legs with a preceding waypoint use the altitude-derived angle clamped to 2.6–6 degrees, anchored at the destination and evaluated using projected along-track distance. Direct targets and single-target routes use the configured angle. Missing preceding altitude suppresses final profile indications. Both final displays share angular deviation. Out-of-range manual angles require confirmation before clamping. Dial overlays mirror the main pointers and PAPI; only outer scale labels remain. Experimental only; no operational guidance.


## v4.0f
Both dial needles can travel one additional unmarked division beyond the outer dots (150% of the marked scale). Markings and sensitivity are unchanged: lateral limit 3.75 degrees, final vertical limit 1.05 degrees, intermediate vertical limit 150 ft, in either direction. Experimental GPS simulation only.

## v4.0g profile revision
Shared geometric profile, reduced-confidence lights, dotted deviation bars, course above dial, and experimental earlier pass detection (180 m gate, 100 degree bearing test). Stale or missing data still suppresses indications. Not validated for flight use.
