#!/usr/bin/env bash
# Vendored from pmc-jenkins-scripts@b35c291204ad445877d6f3c094eb47aea51dc4eb
function rsync_repo_files {
	local RSYNC_SOURCE="${1}"
	local RSYNC_TARGET="${2}"
	local EXCLUDE_MORE="${3}"
	if [[ -z ${3} ]]
	then
		shift 2
	else
		shift 3
	fi

	touch "${RSYNC_SOURCE}/.production-ignore"

	rsync --recursive --links --delete --delete-excluded --times --stats --devices --specials \
		--exclude-from=${RSYNC_SOURCE}/.production-ignore \
		--exclude="${EXCLUDE_MORE}" \
		--exclude='*.css.map' \
		--exclude='*.scss' \
		--exclude='*.sh' \
		--exclude='*.yml' \
		--exclude=.babelrc \
		--exclude=.babelrc.json \
		--exclude=.cache \
		--exclude=.env \
		--exclude=.eslintrc.json \
		--exclude=.git \
		--exclude=.git-blame-ignore-revs \
		--exclude=.github \
		--exclude=.gitignore \
		--exclude=.lighthouse-ci \
		--exclude=.nvmrc \
		--exclude=.pmc-dev.json \
		--exclude=.pmc-scripts \
		--exclude=.production-ignore \
		--exclude=.stylelintrc \
		--exclude=.stylelintrc.json \
		--exclude=.svn \
		--exclude=bitbucket-pipelines.yml \
		--exclude=composer.json \
		--exclude=composer.lock \
		--exclude=confd-configs \
		--exclude=config.rb \
		--exclude=docker-compose.env \
		--exclude=Gruntfile.js \
		--exclude=Makefile \
		--exclude=node_modules \
		--exclude=package-lock.json \
		--exclude=package.json \
		--exclude=phpcs.xml \
		--exclude=phpunit.xml \
		--exclude=pmc-unit-test \
		--exclude=postcss.config.js \
		--exclude=README.md \
		--exclude=README.mdown \
		--exclude=README.txt \
		--exclude=readme.md \
		--exclude=readme.txt \
		--exclude=SECURITY.md \
		--exclude=sonar-project.properties \
		--exclude=tests \
		--exclude=vercel.json \
		--exclude=version-hash \
		--exclude=webpack.config.js \
		"$@" \
		"${RSYNC_SOURCE}/" "${RSYNC_TARGET}/"
}

function restore_plugins {
	local WORKSPACE="${1}"
	local REPO="${2}"
	local DIRECTORY="${3}"

	if [ -n "${EXCLUDE_DIRECTORIES}" ];
		then IFS='|' read -r -a EXCLUDE_ARR <<< "${EXCLUDE_DIRECTORIES}"
		else local EXCLUDE_ARR='do-not-deploy'
	fi

	# restore the plugins/* dir if needed
	for i in "${EXCLUDE_ARR[@]}";
		do
			if [ -d "${WORKSPACE}/${REPO}/${DIRECTORY}/${i}" ]; then
				rm -R "${WORKSPACE}/${REPO}/${DIRECTORY}/${i}"
			fi

			if [ -d "${WORKSPACE}/tmp_${i}" ]; then
				mv -T "${WORKSPACE}/tmp_${i}" "${WORKSPACE}/${REPO}/${DIRECTORY}/${i}"
			fi
	done
}

function exclude_plugins {
	# if it's plugins directory, we need to exclude certain directories from syncing
	local WORKSPACE="${1}"
	local REPO="${2}"
	local DIRECTORY="${3}"

	if [ -n "${EXCLUDE_DIRECTORIES}" ];
		then IFS='|' read -r -a EXCLUDE_ARR <<< "${EXCLUDE_DIRECTORIES}"
		else local EXCLUDE_ARR='do-not-deploy'
	fi

	for i in "${EXCLUDE_ARR[@]}";
		do
			# `client-mu-plugins` does not support exclusions.
			if [[ "${DIRECTORY}" == plugins* || "${DIRECTORY}" == themes* ]]; then
				if [ -d "${WORKSPACE}/${REPO}/${DIRECTORY}/${i}" ]; then
					mv -T "${WORKSPACE}/${REPO}/${DIRECTORY}/${i}" "${WORKSPACE}/tmp_${i}"
				fi
			fi
	done
}

function setup_git_committer {
	local FROM="${1}"
	local TO="${2}"
	cd "${FROM}"
	AUTHOR="$(git log -1 --pretty=format:'%an (%ae)' -- "${@:3}")"
	REVISION="$(git log -1 --pretty=format:'%h' -- "${@:3}")"
	cd "${TO}"
}
