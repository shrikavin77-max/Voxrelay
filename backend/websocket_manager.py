"""
WebSocket Real-Time Telemetry Hub for VOXRELAY.
Coordinates bi-directional messaging between mobile ambulance units and receiving hospital consoles.
Supports heartbeats, connection role tracking, and instant multi-device broadcasting.
"""

from fastapi import WebSocket
from typing import Dict, Set, Any, Optional
import json
import logging
import asyncio
from datetime import datetime

logger = logging.getLogger("voxrelay.ws")


class WebSocketManager:
    def __init__(self):
        # Maps active WebSocket to client info dict: {"role": "ambulance"|"hospital", "device_id": str}
        self.active_connections: Dict[WebSocket, Dict[str, Any]] = {}
        self.lock = asyncio.Lock()

    async def connect(self, websocket: WebSocket, role: str = "general", device_id: str = "unknown"):
        await websocket.accept()
        async with self.lock:
            self.active_connections[websocket] = {
                "role": role,
                "device_id": device_id,
                "connected_at": datetime.utcnow().isoformat() + "Z"
            }
        logger.info(f"WebSocket client connected: role={role}, device_id={device_id}. Total active: {len(self.active_connections)}")

    async def disconnect(self, websocket: WebSocket):
        async with self.lock:
            if websocket in self.active_connections:
                info = self.active_connections.pop(websocket)
                logger.info(f"WebSocket client disconnected: role={info.get('role')}, device_id={info.get('device_id')}. Total active: {len(self.active_connections)}")

    async def broadcast(self, event_type: str, payload: Any, target_role: Optional[str] = None):
        """
        Broadcasts a message to all connected clients or clients matching target_role.
        """
        message = {
            "type": event_type,
            "payload": payload,
            "timestamp": datetime.utcnow().isoformat() + "Z",
        }
        message_json = json.dumps(message)

        dead_connections: Set[WebSocket] = set()
        async with self.lock:
            for ws, info in self.active_connections.items():
                if target_role and info.get("role") != target_role:
                    continue
                try:
                    await ws.send_text(message_json)
                except Exception as e:
                    logger.warning(f"Failed to send to WebSocket client: {e}")
                    dead_connections.add(ws)

            for ws in dead_connections:
                if ws in self.active_connections:
                    del self.active_connections[ws]

    async def send_personal(self, websocket: WebSocket, event_type: str, payload: Any):
        """
        Sends an event directly to a single connection.
        """
        message = {
            "type": event_type,
            "payload": payload,
            "timestamp": datetime.utcnow().isoformat() + "Z",
        }
        try:
            await websocket.send_text(json.dumps(message))
        except Exception as e:
            logger.warning(f"Failed to send personal message: {e}")

    def get_stats(self) -> Dict[str, Any]:
        hospitals = sum(1 for c in self.active_connections.values() if c.get("role") == "hospital")
        ambulances = sum(1 for c in self.active_connections.values() if c.get("role") == "ambulance")
        return {
            "total_clients": len(self.active_connections),
            "hospital_consoles": hospitals,
            "ambulance_units": ambulances,
        }


ws_manager = WebSocketManager()
