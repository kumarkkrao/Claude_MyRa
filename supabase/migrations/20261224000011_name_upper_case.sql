-- The product is called MERA (upper case). Update text already stored from earlier seeds; text an
-- admin wrote stays as written apart from the name. Identifiers (mera.test, @mera/...) are lower case
-- and are not touched: \m and \M match only the whole word "Mera".
update public.notification_template
   set subject = regexp_replace(subject, '\mMera\M', 'MERA', 'g'),
       body = regexp_replace(body, '\mMera\M', 'MERA', 'g'),
       body_html = regexp_replace(body_html, '\mMera\M', 'MERA', 'g')
 where subject ~ '\mMera\M' or body ~ '\mMera\M' or body_html ~ '\mMera\M';

update public.app_setting
   set value = regexp_replace(value::text, '\mMera\M', 'MERA', 'g')::jsonb,
       description = regexp_replace(description, '\mMera\M', 'MERA', 'g')
 where value::text ~ '\mMera\M' or description ~ '\mMera\M';

update public.attribute_definition
   set help_text = regexp_replace(help_text::text, '\mMera\M', 'MERA', 'g')::jsonb,
       find_guide = regexp_replace(find_guide::text, '\mMera\M', 'MERA', 'g')::jsonb
 where help_text::text ~ '\mMera\M' or find_guide::text ~ '\mMera\M';
