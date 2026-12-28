@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Instale o Node.js 24 LTS, de https://nodejs.org. & pause & exit /b 1)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a*100+b<2222?1:0)" || echo Aviso: o minimo recomendado e o Node.js 22.22. Atualize se algo falhar ao abrir.

if not exist "back\node_modules\tsx" (
  echo Instalando o back...
  pushd back & call npm ci --no-audit --no-fund & popd
)
if not exist "back\node_modules\.prisma\client\schema.prisma" (
  pushd back & call npx prisma generate & popd
)
if not exist "app\node_modules\vite" (
  echo Instalando o front...
  pushd app & call npm ci --no-audit --no-fund & popd
)
if not exist "local\node_modules\embedded-postgres" (
  echo Instalando o ambiente local...
  pushd local & call npm install --no-audit --no-fund & popd
)
if not exist "app\dist\index.html" (
  echo Montando o front...
  pushd app & call npm run build & popd
)

node local\iniciar.mjs --abrir
if errorlevel 1 pause
