#!/bin/sh
echo "Launching StalCraft Report Trainer in your default browser..."
if command -v xdg-open >/dev/null 2>&1; then
  xdg-open index.html
elif command -v sensible-browser >/dev/null 2>&1; then
  sensible-browser index.html
else
  echo "Could not find a browser launcher command. Please open index.html manually in your web browser."
fi
