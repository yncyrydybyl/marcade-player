set -uo pipefail
cd /var/home/t/projects/element/widgets/vendor
echo "### yarn install (baut ubrn CLI, kann dauern) ###"
yarn install 2>&1 | tail -8
echo "### bindings build ###"
./build-wasm-bindings.sh
