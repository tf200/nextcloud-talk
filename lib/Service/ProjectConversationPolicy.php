<?php

declare(strict_types=1);
/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Talk\Service;

use OCA\Talk\Room;
use OCP\App\IAppManager;
use OCP\IDBConnection;
use Psr\Log\LoggerInterface;

class ProjectConversationPolicy {
	/** @var array<string, bool> */
	private array $projectConversationCache = [];
	/** @var array<string, bool> */
	private array $projectMemberCache = [];

	public function __construct(
		private IAppManager $appManager,
		private IDBConnection $dbConnection,
		private LoggerInterface $logger,
	) {
	}

	public function isProjectConversation(Room $room): bool {
		$token = $room->getToken();
		if (array_key_exists($token, $this->projectConversationCache)) {
			return $this->projectConversationCache[$token];
		}

		if (!$this->appManager->isInstalled('projectcreatoraio')) {
			return $this->projectConversationCache[$token] = false;
		}

		try {
			$query = $this->dbConnection->getQueryBuilder();
			$result = $query->select($query->func()->count('*', 'project_count'))
				->from('custom_projects')
				->where($query->expr()->eq('talk_conversation_token', $query->createNamedParameter($token)))
				->setMaxResults(1)
				->executeQuery();
			$count = (int)$result->fetchOne();
			$result->closeCursor();

			return $this->projectConversationCache[$token] = $count > 0;
		} catch (\Throwable $e) {
			$this->logger->debug('Could not check project conversation policy', [
				'exception' => $e,
				'token' => $token,
			]);
			return $this->projectConversationCache[$token] = false;
		}
	}

	public function isProjectMember(Room $room, ?string $userId): bool {
		if ($userId === null || $userId === '') {
			return false;
		}

		$cacheKey = $room->getToken() . ':' . $userId;
		if (array_key_exists($cacheKey, $this->projectMemberCache)) {
			return $this->projectMemberCache[$cacheKey];
		}

		if (!$this->isProjectConversation($room)) {
			return $this->projectMemberCache[$cacheKey] = false;
		}

		try {
			$query = $this->dbConnection->getQueryBuilder();
			$result = $query->select($query->func()->count('*', 'member_count'))
				->from('custom_projects', 'p')
				->leftJoin('p', 'group_user', 'gu', $query->expr()->andX(
					$query->expr()->eq('p.project_group_gid', 'gu.gid'),
					$query->expr()->eq('gu.uid', $query->createNamedParameter($userId)),
				))
				->where($query->expr()->eq('p.talk_conversation_token', $query->createNamedParameter($room->getToken())))
				->andWhere($query->expr()->orX(
					$query->expr()->eq('p.owner_id', $query->createNamedParameter($userId)),
					$query->expr()->isNotNull('gu.uid'),
				))
				->setMaxResults(1)
				->executeQuery();
			$count = (int)$result->fetchOne();
			$result->closeCursor();

			return $this->projectMemberCache[$cacheKey] = $count > 0;
		} catch (\Throwable $e) {
			$this->logger->debug('Could not check project conversation membership', [
				'exception' => $e,
				'token' => $room->getToken(),
				'userId' => $userId,
			]);
			return $this->projectMemberCache[$cacheKey] = false;
		}
	}

	public function isProjectGuest(Room $room, ?string $userId): bool {
		return $this->isProjectConversation($room)
			&& !$this->isProjectMember($room, $userId);
	}

	public function canProjectGuestJoin(Room $room): bool {
		return $room->getActiveSince() instanceof \DateTimeInterface;
	}
}
