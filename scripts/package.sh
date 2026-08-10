#!/bin/bash
# ===========================================
# Rxmen Voice Agent - Packaging Script
# ===========================================
# Creates distributable packages for the application

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Get script directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
DIST_DIR="$PROJECT_DIR/dist"
VERSION="1.0.0"

echo -e "${GREEN}📦 Rxmen Voice Agent Packaging Script${NC}"
echo "========================================"
echo "Project: $PROJECT_DIR"
echo "Output:  $DIST_DIR"
echo ""

# Clean and create dist directory
rm -rf "$DIST_DIR"
mkdir -p "$DIST_DIR"

# -------------------------------------------
# 1. Package Chrome Extension
# -------------------------------------------
echo -e "${YELLOW}📌 Packaging Chrome Extension...${NC}"

EXTENSION_ZIP="$DIST_DIR/rxmen-chrome-extension-v$VERSION.zip"

cd "$PROJECT_DIR"
zip -r "$EXTENSION_ZIP" \
    manifest.json \
    background.js \
    capture.html \
    capture.js \
    popup.html \
    popup.js \
    -x "*.git*" -x "*.DS_Store"

echo -e "${GREEN}✅ Chrome Extension: $EXTENSION_ZIP${NC}"

# -------------------------------------------
# 2. Package Backend
# -------------------------------------------
echo -e "${YELLOW}📌 Packaging Backend...${NC}"

BACKEND_DIR="$DIST_DIR/backend"
mkdir -p "$BACKEND_DIR"

cp "$PROJECT_DIR/backend/server.py" "$BACKEND_DIR/"
cp "$PROJECT_DIR/backend/requirements.txt" "$BACKEND_DIR/"
cp "$PROJECT_DIR/backend/Dockerfile" "$BACKEND_DIR/"
cp "$PROJECT_DIR/.env.example" "$BACKEND_DIR/.env.example" 2>/dev/null || true
mkdir -p "$BACKEND_DIR/records"

echo -e "${GREEN}✅ Backend packaged${NC}"

# -------------------------------------------
# 3. Package Frontend
# -------------------------------------------
echo -e "${YELLOW}📌 Packaging Frontend...${NC}"

FRONTEND_DIR="$DIST_DIR/frontend"
mkdir -p "$FRONTEND_DIR"

cp "$PROJECT_DIR/frontend/form.html" "$FRONTEND_DIR/"
cp "$PROJECT_DIR/frontend/form.js" "$FRONTEND_DIR/"
cp "$PROJECT_DIR/frontend/form.css" "$FRONTEND_DIR/"

echo -e "${GREEN}✅ Frontend packaged${NC}"

# -------------------------------------------
# 4. Copy Configuration Files
# -------------------------------------------
echo -e "${YELLOW}📌 Copying configuration files...${NC}"

cp "$PROJECT_DIR/docker-compose.yml" "$DIST_DIR/"
cp "$PROJECT_DIR/README.md" "$DIST_DIR/"
cp "$PROJECT_DIR/.env.example" "$DIST_DIR/" 2>/dev/null || true

# -------------------------------------------
# 5. Create Complete Distribution ZIP
# -------------------------------------------
echo -e "${YELLOW}📌 Creating distribution archive...${NC}"

FULL_ZIP="$DIST_DIR/rxmen-voice-agent-v$VERSION-complete.zip"

cd "$DIST_DIR"
zip -r "$FULL_ZIP" \
    backend/ \
    frontend/ \
    docker-compose.yml \
    README.md \
    .env.example \
    rxmen-chrome-extension-v$VERSION.zip \
    -x "*.DS_Store"

echo -e "${GREEN}✅ Complete package: $FULL_ZIP${NC}"

# -------------------------------------------
# Summary
# -------------------------------------------
echo ""
echo -e "${GREEN}========================================"
echo "✅ Packaging Complete!"
echo "========================================${NC}"
echo ""
echo "Distribution files created in: $DIST_DIR"
echo ""
echo "Files:"
ls -lh "$DIST_DIR"/*.zip 2>/dev/null || true
echo ""
echo -e "${YELLOW}📋 Next Steps for Your Client:${NC}"
echo "1. Extract rxmen-voice-agent-v$VERSION-complete.zip"
echo "2. Copy .env.example to .env and add OPENAI_API_KEY"
echo "3. Run: docker-compose up -d"
echo "4. Load Chrome extension from the zip file"
echo "5. Open frontend/form.html in browser"
echo ""
