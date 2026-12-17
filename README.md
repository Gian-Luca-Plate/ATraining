# A-Training
Private triathlon and strength-training log. The app runs locally and stores plan imports, completed workouts, strength sessions, and drafts in this browser's local storage. Strava credentials stay on the local server.
# A-Training

Private triathlon and strength-training log. The app runs locally and stores plan imports, strength sessions, and drafts in this browser's local storage. Strava credentials stay on the local server.

## Start

Requires Node.js 18 or newer.

```powershell
npm start
```

Open http://localhost:3000.

## Offline und privat

Nach dem ersten Aufruf lädt A-Training die App-Dateien in den Offline-Cache. Danach kannst du sie unter derselben Adresse auch ohne Internet öffnen und Trainings erfassen. Manuelle Einheiten, importierte Pläne und synchronisierte Strava-Aktivitäten werden im lokalen Browserprofil gespeichert. Es gibt keinen Benutzeraccount und keine Cloud-Synchronisierung; Browserdaten löschen oder ein anderes Gerät verwenden bedeutet daher auch, dass diese Einträge dort nicht verfügbar sind. Strava-Synchronisierung benötigt weiterhin Internet.

## Connect Strava

Stravas aktuelle Entwicklerdokumentation verlangt ein aktives Strava-Abo, um eine eigene API-Anwendung anzulegen. Neue Apps sind standardmäßig auf den eigenen Account beschränkt. Ohne API-App und Zugangsdaten ist die automatische Verbindung daher nicht möglich.

1. Create a Strava API application at https://www.strava.com/settings/api.
2. Copy `.env.example` to `.env` and add the application's client ID and client secret.
3. Set the Strava application's **Authorization Callback Domain** to `localhost`.
4. Restart the server and choose **Verbinden** in A-Training.

The app requests read access to activities. The authorization callback is checked with a one-time state value. Tokens are held in server memory and need to be authorized again after a server restart.

## Plan format

Import CSV or JSON. CSV columns are `date,title,type,category,duration,intensity,zone1,zone2,zone3,zone4,zone5,distance,distanceUnit,averagePower,averageHeartRate,intervals,description,notes`. The original columns remain supported. Set `category` to `competition` or `wettkampf` for an event; otherwise it defaults to `training`. Zone values represent minutes; distance uses `km` or `m`; intensity accepts `easy`, `hard`, `key`, `technique`, or `recovery`. Quoted descriptions may contain commas. Imported sessions appear as fixed, clickable entries in the Athlete Hub, where their zones can be inspected and the plan marked complete. JSON can be an array or an object containing a `workouts`, `sessions`, or `plan` array. Dates use `YYYY-MM-DD`.

In **CSV-Trainingsplan**, use **Absolvierte Trainings exportieren** to download the completed activity history with zone values, power, heart rate, strength sets, triathlon segments, and linked post-workout notes. **Geplante Einheiten löschen** clears only the pending plan; completed activities remain in the training history.

Manual endurance entries calculate swim pace in min/100 m and m/s, run pace in min/km, and cycling speed in km/h or m/s. Triathlon entries store swim, bike, and run splits separately.