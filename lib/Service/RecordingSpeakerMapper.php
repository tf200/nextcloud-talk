<?php

declare(strict_types=1);
/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Talk\Service;

class RecordingSpeakerMapper {
	private const MIN_SPEAKER_DURATION_SECONDS = 5.0;
	private const MIN_OVERLAP_SECONDS = 5.0;
	private const MIN_ACTIVITY_SPEAKER_DURATION_SECONDS = 1.0;
	private const MIN_ACTIVITY_OVERLAP_SECONDS = 0.5;
	private const MIN_COVERAGE = 0.55;
	private const MIN_SHARE = 0.70;
	private const MIN_DOMINANCE = 2.0;

	/**
	 * @param list<mixed> $diarizedSegments
	 * @param array<string, mixed>|null $speakerTimeline
	 * @return array<string, string>
	 */
	public function mapSpeakers(array $diarizedSegments, ?array $speakerTimeline, bool $speakerLabelsMayResetAcrossChunks = false): array {
		if ($speakerLabelsMayResetAcrossChunks || $speakerTimeline === null || !isset($speakerTimeline['segments']) || !is_array($speakerTimeline['segments'])) {
			return [];
		}
		$useActivitySegments = isset($speakerTimeline['activitySegments']) && is_array($speakerTimeline['activitySegments']) && $speakerTimeline['activitySegments'] !== [];
		$speakerSegments = $useActivitySegments ? $speakerTimeline['activitySegments'] : $speakerTimeline['segments'];
		$minSpeakerDuration = $useActivitySegments ? self::MIN_ACTIVITY_SPEAKER_DURATION_SECONDS : self::MIN_SPEAKER_DURATION_SECONDS;
		$minOverlap = $useActivitySegments ? self::MIN_ACTIVITY_OVERLAP_SECONDS : self::MIN_OVERLAP_SECONDS;

		$speakerDurations = $this->speakerDurations($diarizedSegments);
		$overlaps = $this->overlaps($diarizedSegments, $speakerSegments);
		$candidates = [];

		foreach ($overlaps as $speaker => $participantOverlaps) {
			$speakerDuration = $speakerDurations[$speaker] ?? 0.0;
			if ($speakerDuration < $minSpeakerDuration) {
				continue;
			}

			arsort($participantOverlaps, SORT_NUMERIC);
			$bestName = array_key_first($participantOverlaps);
			if (!is_string($bestName)) {
				continue;
			}

			$bestOverlap = (float)$participantOverlaps[$bestName];
			$secondOverlap = (float)(array_values($participantOverlaps)[1] ?? 0.0);
			$totalOverlap = array_sum($participantOverlaps);
			$coverage = $bestOverlap / $speakerDuration;
			$share = $totalOverlap > 0.0 ? $bestOverlap / $totalOverlap : 0.0;
			$dominance = $secondOverlap > 0.0 ? $bestOverlap / $secondOverlap : INF;

			if ($bestOverlap < $minOverlap
				|| $coverage < self::MIN_COVERAGE
				|| $share < self::MIN_SHARE
				|| $dominance < self::MIN_DOMINANCE) {
				continue;
			}

			$candidates[] = [
				'speaker' => $speaker,
				'name' => $bestName,
				'score' => $coverage * $share,
			];
		}

		usort($candidates, static fn (array $a, array $b): int => $b['score'] <=> $a['score']);

		$mapping = [];
		$usedNames = [];
		foreach ($candidates as $candidate) {
			if (isset($usedNames[$candidate['name']])) {
				continue;
			}

			$mapping[$candidate['speaker']] = $candidate['name'];
			$usedNames[$candidate['name']] = true;
		}

		return $mapping;
	}

	/**
	 * @param list<mixed> $segments
	 * @return array<string, float>
	 */
	private function speakerDurations(array $segments): array {
		$durations = [];
		foreach ($segments as $segment) {
			if (!is_array($segment) || !isset($segment['speaker'])) {
				continue;
			}

			$speaker = trim((string)$segment['speaker']);
			$start = $this->numberOrNull($segment['start'] ?? null);
			$end = $this->numberOrNull($segment['end'] ?? null);
			if ($speaker === '' || $start === null || $end === null || $end <= $start) {
				continue;
			}

			$durations[$speaker] = ($durations[$speaker] ?? 0.0) + ($end - $start);
		}

		return $durations;
	}

	/**
	 * @param list<mixed> $diarizedSegments
	 * @param list<mixed> $speakerSegments
	 * @return array<string, array<string, float>>
	 */
	private function overlaps(array $diarizedSegments, array $speakerSegments): array {
		$overlaps = [];
		foreach ($diarizedSegments as $diarizedSegment) {
			if (!is_array($diarizedSegment) || !isset($diarizedSegment['speaker'])) {
				continue;
			}

			$speaker = trim((string)$diarizedSegment['speaker']);
			$start = $this->numberOrNull($diarizedSegment['start'] ?? null);
			$end = $this->numberOrNull($diarizedSegment['end'] ?? null);
			if ($speaker === '' || $start === null || $end === null || $end <= $start) {
				continue;
			}

			foreach ($speakerSegments as $speakerSegment) {
				if (!is_array($speakerSegment)) {
					continue;
				}

				$name = trim((string)($speakerSegment['displayName'] ?? ''));
				$speakerStart = $this->numberOrNull($speakerSegment['start'] ?? null);
				$speakerEnd = $this->numberOrNull($speakerSegment['end'] ?? null);
				if ($name === '' || $speakerStart === null || $speakerEnd === null || $speakerEnd <= $speakerStart) {
					continue;
				}

				$overlap = min($end, $speakerEnd) - max($start, $speakerStart);
				if ($overlap <= 0.0) {
					continue;
				}

				$overlaps[$speaker][$name] = ($overlaps[$speaker][$name] ?? 0.0) + $overlap;
			}
		}

		return $overlaps;
	}

	private function numberOrNull(mixed $value): ?float {
		if (!is_int($value) && !is_float($value)) {
			return null;
		}

		return (float)$value;
	}
}
