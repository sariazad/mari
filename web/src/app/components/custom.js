// مرئي — نموذج الحقول المخصصة لمجموعة (field_schema) بقيمها، مع عرض أخطاء custom.<key>.
import { h } from '../../core/dom.js';
import { t, pick } from '../../core/i18n.js';

export function customForm(schema = [], values = {}, { only } = {}) {
    const list = (schema || []).filter((f) => !only || only(f));
    const inputs = list.map((f) => {
        const id = `cf-${f.key}-${Math.random().toString(36).slice(2, 7)}`;
        const v = values?.[f.key];
        const err = h('div.err', { role: 'alert' });
        let input, get;
        switch (f.type) {
            case 'textarea': input = h('textarea.textarea', { id, rows: 3 }); input.value = v ?? ''; get = () => input.value; break;
            case 'number': case 'year': input = h('input.input', { id, type: 'number', step: f.type === 'year' ? '1' : 'any', min: f.type === 'year' ? 1800 : null, max: f.type === 'year' ? 2200 : null, dir: 'ltr', value: v ?? '' }); get = () => (input.value === '' ? null : Number(input.value)); break;
            case 'date': input = h('input.input', { id, type: 'date', dir: 'ltr', value: v || '' }); get = () => input.value || null; break;
            case 'select': input = h('select.select', { id }, h('option', { value: '' }, '—'), f.options.map((o) => h('option', { value: o, selected: o === v }, o))); get = () => input.value || null; break;
            case 'bool': {
                input = h('input', { id, type: 'checkbox', checked: !!v });
                return { key: f.key, el: h('div.field', h('label.check', h('span.switch', input, h('span')), h('span', pick(f, 'label'))), err), get: () => input.checked, err, input };
            }
            default: input = h('input.input', { id, value: v ?? '' }); get = () => input.value.trim() || null;
        }
        return { key: f.key, el: h(`div.field${f.type === 'textarea' ? '.wide' : ''}`, h('label', { for: id }, pick(f, 'label'), f.required ? h('span.req', ' *') : null), input, f.help_ar ? h('div.hint', f.help_ar) : null, err), get, err, input };
    });
    return {
        el: h('div.form-grid', inputs.map((i) => i.el)),
        empty: !inputs.length,
        values() { return Object.fromEntries(inputs.map((i) => [i.key, i.get()])); },
        setErrors(errors = []) {
            for (const i of inputs) { i.err.textContent = ''; i.input.classList?.remove('invalid'); }
            for (const e of errors) { const i = inputs.find((x) => `custom.${x.key}` === e.field); if (i) { i.err.textContent = t(`errors.${e.code}`); i.input.classList?.add('invalid'); } }
        },
    };
}
