import React, { useEffect } from "react";
import { MapContainer, TileLayer, Marker, Popup, useMapEvents, useMap } from "react-leaflet";
import L from "leaflet";

delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: require("leaflet/dist/images/marker-icon-2x.png"),
  iconUrl: require("leaflet/dist/images/marker-icon.png"),
  shadowUrl: require("leaflet/dist/images/marker-shadow.png"),
});

function LocationPicker({ onLocationSelect }) {
  useMapEvents({
    click(e) {
      onLocationSelect(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function Recenter({ point }) {
  const map = useMap();
  useEffect(() => {
    if (point) map.setView([point.lat, point.lng], 17);
  }, [point, map]);
  return null;
}

function MapView({ reports = [], onLocationSelect = null, selectedLat = null, selectedLng = null, focusPoint = null }) {
  const defaultCenter = [17.9784, 79.5941];

  return (
    <div className="map-container">
      <MapContainer center={defaultCenter} zoom={13} style={{ height: "100%", width: "100%" }}>
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {onLocationSelect && <LocationPicker onLocationSelect={onLocationSelect} />}
        <Recenter point={focusPoint} />
        {selectedLat && selectedLng && (
          <Marker position={[selectedLat, selectedLng]}>
            <Popup>📍 Selected Location</Popup>
          </Marker>
        )}
        {reports.map((report) => (
          <Marker key={report.id} position={[report.latitude, report.longitude]}>
            <Popup>
              <div>
                <strong>{report.title}</strong><br />
                Category: {report.category}<br />
                Status: {report.status}<br />
                Ticket: {report.ticket_id}
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}

export default MapView;