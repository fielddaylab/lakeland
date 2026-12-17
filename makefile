# Builds Lakeland for the Vault CDN into dist/.
# CI (.github/workflows/publish.yml) runs `make build` and publishes dist/ to
# builds.vaultlearninggames.org/fieldday/lakeland/<branch>/.

OUT := dist
BUNDLE := src/ogdlog.bundle.js

# Repo files that aren't part of the game.
# NOTE: this used to be `rsync -a`, which is not installed on every build host
# (it fails `make: rsync: No such file or directory`, exit 127). A tar pipe does
# the same job with only coreutils, so the build is reproducible anywhere.
EXCLUDES := --exclude=./.git --exclude=./.github --exclude=./.gitignore --exclude=.DS_Store \
	--exclude=./$(OUT) --exclude=./makefile --exclude=./Makefile --exclude=./README.md \
	--exclude=./rsync-exclude --exclude=./docs --exclude=./node_modules --exclude=./test \
	--exclude=./package.json --exclude=./package-lock.json

.PHONY: build clean run server bundle test bytes img

node_modules:
	npm ci

# Bundles the opengamedata-log-js package (an ES module) into an IIFE that the
# game's plain <script> tags can load.
bundle: node_modules
	npm run build:log

# Checks the bundled logger produces the expected OGD 1.0 request. No network.
test: bundle
	node test/ogdlog.smoke.js

# Measures the OGD 1.0 enrichment cost in real captured POST bytes, baseline
# (OGD1.0 branch head) vs enriched (working tree). Reports the event-size
# distribution too: 6 gamestate snapshots carry ~65% of session bytes, so the
# gate is applied to the delta EXCLUDING them. Needs git history.
bytes: bundle
	node test/ogdbytes.js

build: bundle
	rm -rf $(OUT) && mkdir -p $(OUT)
	tar -cf - $(EXCLUDES) ./ | tar -xf - -C $(OUT)/
	@echo "Built Lakeland into $(OUT)/"

clean:
	rm -rf $(OUT) $(BUNDLE)

# Local play: open the game, or serve it at http://localhost:8000
run:
	open ./index.html

server:
	python3 -m http.server 8000

# Pad a sprite to 104x152: make img i=path/to/image.png
img:
	magick identify $(i)
	convert $(i) -background none -gravity South -extent 104x152 output.png
