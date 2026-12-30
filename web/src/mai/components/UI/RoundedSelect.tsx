import React, { Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { NodeParamDropdown, type NodeDropdownActive, type NodeParamOption } from './NodeParamDropdown';

import './RoundedSelect.css';

type Props = Omit<React.HTMLAttributes<HTMLDivElement>, 'onChange' | 'children'> & {
    value: string | number;
    onValueChange: (value: string) => void;
    children: React.ReactNode;
    disabled?: boolean;
    autoFocus?: boolean;
    isDark?: boolean;
};

function optionText(children: React.ReactNode): string {
    return Children.toArray(children).map(child => isValidElement<{ children?: React.ReactNode }>(child)
        ? optionText(child.props.children) : String(child)).join('');
}

export function roundedSelectOptions(children: React.ReactNode): NodeParamOption[] {
    const options: NodeParamOption[] = [];
    Children.forEach(children, child => {
        if (!isValidElement<{ children?: React.ReactNode; value?: string | number; disabled?: boolean }>(child)) return;
        if (child.type === 'option') {
            const label = optionText(child.props.children);
            options.push({ value: String(child.props.value ?? label), label, disabled: child.props.disabled });
        } else if (child.type === React.Fragment) options.push(...roundedSelectOptions(child.props.children));
    });
    return options;
}

/** Existing model menu with the field's original layout, values and option labels. */
export function RoundedSelect({ value, onValueChange, children, disabled, autoFocus, isDark, id,
    className = '', title, 'aria-label': ariaLabel, onPointerDown, ...props }: Props) {

    const scopeId = useId();
    const anchor = useRef<HTMLDivElement>(null);
    const [menu, setMenu] = useState<NodeDropdownActive>(null);
    useEffect(() => { if (disabled) setMenu(null); }, [disabled]);
    useLayoutEffect(() => {
        if (autoFocus) anchor.current?.querySelector('button')?.focus();
    }, [autoFocus]);
    return <div {...props} ref={anchor} title={title} data-model-select-area data-disabled={disabled || undefined} data-value={value}
        className={`rounded-select ${className}`} onPointerDown={event => { onPointerDown?.(event); event.stopPropagation(); }}>
        <NodeParamDropdown id={id} scopeId={scopeId} dropdownType="rounded-select" value={String(value)}
            options={roundedSelectOptions(children)} translateLabels={false} isDark={isDark ?? true}
            disabled={disabled} activeDropdown={disabled ? null : menu} setActiveDropdown={setMenu}
            onSelect={next => { if (next !== String(value)) onValueChange(next); }} ariaLabel={ariaLabel} buttonTitle={title} buttonVariant="bare"
            buttonClassName="rounded-select-button" menuClassName="settings-model-select-menu rounded-select-menu"
            menuPlacement="auto" maxMenuHeight={360} trackAnchorAnimation={false} captureEscape />
    </div>;
}
