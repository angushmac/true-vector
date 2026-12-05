# True Vector v4.0h BETA

This release starts from the supplied v4.0g ZIP. It preserves the MAIN, MAP and ILS/GS instrument layouts and adds a recording marker during an active session. Data management is under two collapsible sections in the existing controls. The build remains experimental and is for ground testing only.

## Deployment and use

Extract the release ZIP and put its web files at the root of the existing GitHub Pages repository. Include the new `data.js` with the updated HTML, JavaScript, CSS, manifest, icon and service worker. The app footer shows the HTTPS installation hint when served. After deployment, reload and confirm **V4.0h · BETA** in the header. The test scripts are optional for hosting.

| Task | Where to do it |
| --- | --- |
| Export one target or route | Select the item in Targets or Routes. In **Import, export and backup**, choose Selected target or Selected route. |
| Export a full library | Choose All targets or All routes. JSON preserves the stored record fields and coordinate precision. CSV uses a fixed header, decimal degrees and feet. |
| Back up and restore | Choose the JSON backup for targets, routes and the default glide angle and flash threshold. On the receiving device, choose the file, read the preview, then apply. |
| Transfer files | Try **Share file** on a browser that supports native sharing of that file type. Otherwise use **Download**, then move or attach the file using the service of your choice. |
| Exchange RNP-style text | Export a selected route as text. In **Paste RNP table**, enter a new route title, paste the text and check the preview before saving. |
| Record and export a track | Start GPS, activate a route if desired, then name and start a recording under **Historic tracks**. Stop and select the track to rename, download, share or delete it. |

Imports merge with the libraries. Duplicate target records are skipped where their incoming fields already match. Conflicting target records are added separately. Conflicting route names receive a numbered import suffix shown in the preview. Backup settings take effect only on applying the preview. Route exports contain independent waypoint snapshots. The backup covers the editable target and route libraries and their settings. Historic tracks have their own export controls, and the AIRAC lookup file is maintained separately.

The True Vector RNP-style export uses tab-separated sequence, path, name, latitude, longitude and elevation. The existing compact-coordinate parser still recognises the previous procedure table layout. The reader also handles line-ending differences, copied whitespace and spaced hemisphere-prefix coordinates in that layout. It flags missing height, rejects missing coordinates and stops on unsupported intermediate path terminators. A recognised unsupported terminal row is called out and excluded. Verify each row with the source. Plain-text copies can lose constraint notation. Use JSON to retain route settings and full record metadata.

## Source review and corrections

| Area | v4.0g finding | v4.0h change |
| --- | --- | --- |
| Startup and persistence | One broad restore block could stop startup after a malformed unrelated record. Library changes used separate local-storage entries for routes, angles and targets. | Read entries independently and check stored types. Write target, route and setting changes together. Import commits before updating the UI. An already-observed cross-tab change blocks a stale library write. |
| GPS interruption and confidence | A stale fix could still leave old numbers on MAIN, and progression could read the previous fix across a gap. Callbacks after Stop could update the screen. | Validate fix coordinates, timestamps and reported accuracy. Suppress stale or interrupted readouts and reset closing-rate history and sequencing history. Ignore callbacks from a stopped watch. |
| Automatic progression | A close-pass heuristic could compare fixes acquired for different legs or separated by a long pause. | Compare consecutive fixes from the same leg, less than 15 seconds apart, with horizontal accuracy within 30 m. Keep the existing 180 m proximity and 100° bearing-change gates and manual Back/Fwd controls. |
| Instrument consistency | PAPI and GS shared a geometric profile. The dial's display logic could only be inspected through drawing. MAP used its own projection. | Keep the shared profile and compute dial deviations independently of drawing so diagnostics can capture the values. Test GS agreement, PAPI thresholds, Localiser sign, MAP orientation and range under the same geodesy. MAP remains a north-up schematic with an exaggerated relative height axis. |
| Recovery and export | No portable libraries, historic track archive or diagnostic file. | Add explicit import review, JSON and CSV exchange, named track recordings, and KML, CSV and JSON track exports. Store samples in bounded chunks and retain saved chunks when the quota is reached or the page is interrupted. |
| Offline cache | The service worker deleted other same-origin caches and could return the HTML page for missing non-page resources. | Restrict cleanup to True Vector caches and restrict HTML fallback to page navigations. Precache the new data script. |

The final profile still uses the v4.0g leg reference and angle limits. Localiser still uses the previous waypoint or a captured activation position. MAP shows intended waypoint geometry and GPS breadcrumbs for context. These are different views of the same waypoint set. MAP has no procedure turn geometry or terrain. Reported accuracy is a browser estimate. The automatic sequencing heuristic can still miss a pass or advance early, especially near a turn or while fixes scatter.

## Recording and altitude limits

The intended route is captured at recording start. Each saved fix includes the active waypoint, timestamps, position, raw reported accuracy, track, speed, and relevant geometry or indication reasons. Recording normally saves at up to one sample per second, with exceptions for progression or recovery. Sessions are capped at 18,000 samples and 100 stored track entries, with browser quota able to stop a session earlier. A reload leaves a prior unfinished session available as interrupted. Keep one recording tab open in the foreground during ground tests. Browser data can be cleared by the device or user.

KML uses separate styles for intended and actual paths, time-stamped actual fixes, and named intended waypoints. Gaps and changes in height availability split the recorded path. Browser GPS height is reported relative to the WGS84 ellipsoid where available. Intended route heights are entered as AMSL and KML absolute height is interpreted as sea-level height. The export writes the raw GPS values without a geoid conversion, so actual heights can appear offset. Missing height is shown on terrain in KML and remains unknown in JSON and CSV.

## Verification

**13 tests passed** in the delivery run, comprising 11 Node tests and two headless Chromium scenarios. JavaScript syntax checks passed and the final ZIP was integrity checked.

- Node tests covered target and route round trips, malformed input, collision handling, KML timestamp and segment structure, antimeridian range and bearing, PAPI thresholds, shared GS profile, Localiser sign, MAP projection, sequencing across GPS loss and RNP input.
- Chromium tests exercised legacy migration with damaged lookup data, backup download and restore, RNP export and paste, simulated GPS, all three REC indicators, KML XML parsing, diagnostic downloads and offline reload. A second scenario verified stale display suppression and previously saved samples surviving simulated quota exhaustion.
- Run the numerical tests with `node --test tests/regression.cjs`. Serve the release directory at `http://127.0.0.1:8125/` for the browser tests. With Playwright installed, run `node --test tests/browser.cjs`. Set `CHROMIUM` to the Chromium executable path as needed.

## Remaining device checks

Ground-test iPhone Safari and the Home Screen version for GPS permission and reacquisition, screen locking, interruptions, viewport fit, and real download and share behavior for each format. Test Windows Edge and Excel with real files and check Google Earth rendering. The release was exercised with simulated location and storage conditions in Chromium. Live GPS, native share destinations, Google Earth rendering, and iPhone or Windows devices were unavailable for verification. Flight use is outside the validation scope.

### Technical references

- [Web Share file support and secure contexts](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/canShare)
- [W3C Geolocation specification](https://www.w3.org/TR/geolocation/)
- [Google KML reference](https://developers.google.com/kml/documentation/kmlreference)
