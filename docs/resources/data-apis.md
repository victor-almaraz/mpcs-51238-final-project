# Live data APIs

Live data lets a piece follow the world as it changes: the weather, earthquakes, a space station's orbit, and edits and posts as they happen. This page lists public sources of live data that a piece can read with `web-in`, `web-stream`, or `web-socket`. None of them requires an account or a key. Each entry gives the endpoint, describes the data it carries, and shows a call that reads it. Every endpoint returns JSON, and each field is a JSON Pointer into that JSON ([Web data](../language.md#web-data)). The Example column names the piece in `examples/` that uses the source. Each provider's documentation states its terms and limits. Do not poll faster than the data changes.

| API | Carries | Primitive | Example |
|---|---|---|---|
| [Open-Meteo](#open-meteo) | Current weather anywhere | `web-in` | `weather` |
| [USGS earthquakes](#usgs-earthquakes) | Earthquakes in the past hour | `web-in` | |
| [ISS position](#iss-position) | The International Space Station's latitude and longitude | `web-in` | |
| [Wikimedia recent changes](#wikimedia-recent-changes) | Every edit to a Wikimedia wiki, as it happens | `web-stream` | `edits` |
| [Bluesky Jetstream](#bluesky-jetstream) | Every public Bluesky post, as it happens | `web-socket` | `firehose` |

## Open-Meteo

Use the weather for values that drift slowly during a piece, such as a pitch or a noise level. The `weather` example sets the pitch of a tone from the temperature and the level of a noise from the wind speed.

Open-Meteo gives current conditions at a latitude and longitude, such as temperature, wind, precipitation, and cloud cover. The URL's `current` list specifies which values the response contains. Documentation: <https://open-meteo.com/en/docs>.

```lisp
(define forecast
  "https://api.open-meteo.com/v1/forecast?latitude=41.88&longitude=-87.63&current=temperature_2m,wind_speed_10m")
(web-in :url forecast :every 60s :fields ["/current/temperature_2m" "/current/wind_speed_10m"] :value weather)
```

`weather` is a control pipe with two channels. The first carries the temperature in degrees Celsius, and the second carries the wind speed in km/h.

## USGS earthquakes

Use earthquakes for sparse, irregular values. The count changes when an earthquake is recorded or leaves the past hour, and the latest magnitude changes when a new earthquake is recorded.

The United States Geological Survey publishes a GeoJSON feed of every earthquake recorded in the past hour. The feed is regenerated every minute. Other feeds cover the past day, week, and month, and some include only larger magnitudes. Documentation: <https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php>.

```lisp
(web-in :url "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson"
        :every 60s :fields ["/metadata/count" "/features/0/properties/mag"] :value quakes)
```

`quakes` carries the number of earthquakes in the past hour and the magnitude of the latest one.

## ISS position

Use the station's position for values that change steadily and repeat with each orbit.

The endpoint gives the International Space Station's position over the Earth. It serves plain HTTP only. It returns the coordinates as strings that contain numbers, and `web-in` reads them as numbers. Documentation: <http://open-notify.org/Open-Notify-API/ISS-Location-Now/>.

```lisp
(web-in :url "http://api.open-notify.org/iss-now.json"
        :every 5s :fields ["/iss_position/latitude" "/iss_position/longitude"] :value station)
```

`station` carries the latitude (−90 to 90) and the longitude (−180 to 180), in degrees.

## Wikimedia recent changes

Use the stream of edits to trigger notes. The `edits` example plucks a note for each edit, with a velocity set by the page's new length.

The source is a stream of server-sent events, one for each change to a page on any Wikimedia wiki. Several events arrive each second. Wikimedia asks every client to identify itself in a `User-Agent` header. Documentation: <https://wikitech.wikimedia.org/wiki/Event_Platform/EventStreams>.

```lisp
(web-stream :url "https://stream.wikimedia.org/v2/stream/recentchange"
            :headers ["User-Agent: my-piece"]
            :fields ["/length/new"]
            :value size
            :out edits)
```

Each change sends an event on `edits`. `size` carries the page's new length in bytes.

## Bluesky Jetstream

Use the stream of posts to trigger notes, one for each message. The `firehose` example plays a short FM note for each message.

The source is a WebSocket stream of public activity on the Bluesky network. The collections listed in the URL filter the stream. The collection `app.bsky.feed.post` contains posts. Documentation: <https://github.com/bluesky-social/jetstream>.

```lisp
(web-socket :url "wss://jetstream2.us-east.bsky.network/subscribe?wantedCollections=app.bsky.feed.post"
            :fields ["/time_us"]
            :out posts)
```

Each message on the stream sends an event on `posts`. Jetstream's documentation describes which kinds of message pass the collection filter.
