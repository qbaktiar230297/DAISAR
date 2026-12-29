<?php
declare(strict_types=1);

final class Iin
{
    public static function birthDate(string $iin): ?string
    {
        if (!preg_match('/^\d{12}$/', $iin)) {
            return null;
        }
        $century = (int)$iin[6];
        if ($century < 1 || $century > 6) {
            return null;
        }
        $year = ($century <= 2 ? 1800 : ($century <= 4 ? 1900 : 2000)) + (int)substr($iin, 0, 2);
        $month = (int)substr($iin, 2, 2);
        $day = (int)substr($iin, 4, 2);
        return checkdate($month, $day, $year) ? sprintf('%04d-%02d-%02d', $year, $month, $day) : null;
    }

    public static function validationError(string $iin): ?string
    {
        if (!preg_match('/^\d{12}$/', $iin)) {
            return 'ИИН должен состоять из 12 цифр';
        }
        $birth = self::birthDate($iin);
        if ($birth === null) {
            return 'В ИИН указана несуществующая дата рождения';
        }
        if ($birth > gmdate('Y-m-d')) {
            return 'Дата рождения в ИИН находится в будущем';
        }
        $digits = array_map('intval', str_split($iin));
        $weights = [[1,2,3,4,5,6,7,8,9,10,11], [3,4,5,6,7,8,9,10,11,1,2]];
        foreach ($weights as $row) {
            $sum = 0;
            for ($i = 0; $i < 11; $i++) {
                $sum += $digits[$i] * $row[$i];
            }
            $digit = $sum % 11;
            if ($digit !== 10) {
                return $digit === $digits[11] ? null : 'Неверная контрольная цифра ИИН — проверьте номер';
            }
        }
        return 'Неверная контрольная цифра ИИН — проверьте номер';
    }
}
