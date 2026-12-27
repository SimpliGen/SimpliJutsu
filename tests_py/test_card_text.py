from simplijutsu_nodes import card_text as ct


def test_people_prompt_wraps_words_in_the_card_sentence():
    v = ct.card_config('people')
    assert ct.card_prompt('people', 'the woman in the green jacket') == (
        v['promptPrefix'] + 'woman in the green jacket' + v['promptSuffix'])


def test_people_prompt_drops_the_sentence_people_type_themselves():
    assert ct.card_prompt('people', 'Replace the man in red with my character.') == ct.card_prompt('people', 'man in red')


def test_prompt_drops_a_repeated_prefix_word():
    assert ct.card_prompt('things', 'the red mug') == ct.card_prompt('things', 'red mug')


def test_prompt_keeps_a_single_word_equal_to_the_prefix_end():
    v = ct.card_config('things')
    assert ct.card_prompt('things', 'the') == v['promptPrefix'] + 'the' + v['promptSuffix']


def test_green_screen_switch_appends_its_sentence():
    v = ct.card_config('people')
    assert ct.card_prompt('people', 'man in red', {'greenScreen': True}).endswith(
        v['promptSuffix'] + v['promptSwitches']['greenScreen'])
    assert ct.card_prompt('people', 'man in red', {'unknown': True}) == ct.card_prompt('people', 'man in red')
    assert ct.card_prompt('people', 'man in red', {'greenScreen': False}) == ct.card_prompt('people', 'man in red')


def test_motion_wraps_the_scene():
    v = ct.card_config('motion')
    assert ct.card_prompt('motion', 'walks down a cobbled street.') == (
        v['promptPrefix'] + 'walks down a cobbled street' + v['promptSuffix'])


def test_empty_words_give_an_empty_prompt():
    assert ct.card_prompt('motion', '  . ') == ''
    assert ct.card_prompt('people', 'replace the') == ''


def test_sizes_come_from_the_pack():
    assert ct.size_labels('people')[:4] == ['480p', '544p', '608p', '672p']
    assert ct.default_size('people') == '480p'


def test_single_pass_limits():
    assert ct.single_pass_limits() == (5, 24)


def test_unknown_card_raises():
    import pytest
    with pytest.raises(ValueError):
        ct.card_config('restyle')


def test_picture_slots_come_from_the_pack():
    assert ct.picture_slots('people') == 2
    assert ct.picture_slots('things') == 2
    assert ct.picture_slots('motion') == 1
