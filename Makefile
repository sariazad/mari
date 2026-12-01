SHELL := /bin/bash
COMPOSE := docker compose
EXEC := $(COMPOSE) exec -T app

.PHONY: help setup env build up down restart logs ps migrate seed demo test shell horizon-status offline-bundle

help:
	@echo "make setup           First run: .env + secrets, build, start, migrate, seed demo collection + admin"
	@echo "make up / down       Start / stop the stack"
	@echo "make demo            Generate a 30s test video and push it through the pipeline"
	@echo "make test            Run the feature-test suite (uses mari_test DB)"
	@echo "make logs            Follow logs"
	@echo "make offline-bundle  Build a self-contained bundle for an offline host (see deploy/offline)"

env:
	@if [ ! -f .env ]; then \
		cp .env.example .env; \
		sed -i "s|^DB_PASSWORD=.*|DB_PASSWORD=$$(openssl rand -hex 16)|" .env; \
		sed -i "s|^MEILISEARCH_KEY=.*|MEILISEARCH_KEY=$$(openssl rand -hex 24)|" .env; \
		sed -i "s|^MARI_S3_SECRET=.*|MARI_S3_SECRET=$$(openssl rand -hex 24)|" .env; \
		sed -i "s|^MARI_MEDIA_SECRET=.*|MARI_MEDIA_SECRET=$$(openssl rand -hex 32)|" .env; \
		sed -i "s|^MARI_INTERNAL_TOKEN=.*|MARI_INTERNAL_TOKEN=$$(openssl rand -hex 32)|" .env; \
		sed -i "s|^MARI_ADMIN_PASSWORD=.*|MARI_ADMIN_PASSWORD=$$(openssl rand -base64 12 | tr -d '/+=')|" .env; \
		sed -i "s|^APP_KEY=.*|APP_KEY=base64:$$(openssl rand -base64 32)|" .env; \
		echo ".env created with generated secrets"; \
	else \
		echo ".env already exists — leaving it untouched"; \
	fi

build:
	$(COMPOSE) build

up:
	$(COMPOSE) up -d

down:
	$(COMPOSE) down

restart:
	$(COMPOSE) restart

logs:
	$(COMPOSE) logs -f --tail=100

ps:
	$(COMPOSE) ps

setup: env build up
	@echo "Waiting for the app container to finish migrations..."
	@for i in $$(seq 1 60); do \
		$(EXEC) php artisan migrate:status >/dev/null 2>&1 && break; sleep 3; \
	done
	$(EXEC) php artisan migrate --force
	$(EXEC) php artisan mari:storage:init
	$(EXEC) php artisan db:seed --force
	$(EXEC) php artisan scout:sync-index-settings
	@echo ""
	@echo "Mar'i is up:  $$(grep ^APP_URL .env | cut -d= -f2)"
	@echo "Admin panel:  $$(grep ^APP_URL .env | cut -d= -f2)/admin"
	@echo "Admin login:  $$(grep ^MARI_ADMIN_EMAIL .env | cut -d= -f2) / $$(grep ^MARI_ADMIN_PASSWORD .env | cut -d= -f2)"

migrate:
	$(EXEC) php artisan migrate --force

seed:
	$(EXEC) php artisan db:seed --force

demo:
	$(EXEC) php artisan mari:demo-video

test:
	# Always rebuild: `compose run` reuses a stale image otherwise.
	$(COMPOSE) -f docker-compose.yml -f docker-compose.test.yml --profile test build test
	$(COMPOSE) -f docker-compose.yml -f docker-compose.test.yml --profile test run --rm test

shell:
	$(COMPOSE) exec app bash

horizon-status:
	$(EXEC) php artisan horizon:status

offline-bundle:
	./deploy/offline/build-bundle.sh
